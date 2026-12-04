// PolarisNetworkGate — the user's network mode, enforced for every NSURLSession.
//
// Modes (persisted in NSUserDefaults so they apply before JS runs):
//   full    — nothing blocked (default).
//   open    — commercial / keyed APIs blocked (TomTom, Google, Mapillary/Meta, …).
//   offline — everything blocked except loopback; while a user-started download
//             runs it behaves like `open`.
//
// A URLProtocol is inserted into every default and ephemeral session
// configuration (swizzled at image load, before any module creates a session) and
// registered for the shared session. It claims only the requests the mode
// forbids and fails them with NSURLErrorNotConnectedToInternet, so allowed
// traffic never goes through it. This covers RN fetch, images, MapLibre tiles
// (phone and CarPlay) and file downloads. Background sessions (user region
// downloads) and non-HTTP sockets (P2P mesh) are outside it: JS gates those.

#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import <React/RCTBridgeModule.h>

static NSString *const kModeKey = @"polaris.networkMode";
static NSString *const kHandledKey = @"PolarisNetworkGateHandled";

typedef NS_ENUM(NSInteger, PNGMode) { PNGModeFull = 0, PNGModeOpen = 1, PNGModeOffline = 2 };

static _Atomic NSInteger gMode = PNGModeFull;
static _Atomic NSInteger gUserDownloads = 0;
static _Atomic NSInteger gBlocked = 0;

static PNGMode PNGModeFromString(NSString *value) {
  if ([value isEqualToString:@"open"]) return PNGModeOpen;
  if ([value isEqualToString:@"offline"]) return PNGModeOffline;
  return PNGModeFull;
}

static NSString *PNGModeName(NSInteger mode) {
  switch (mode) {
    case PNGModeOpen: return @"open";
    case PNGModeOffline: return @"offline";
    default: return @"full";
  }
}

/// Hosts of commercial or keyed APIs (suffix match on a dot boundary).
static BOOL PNGIsCommercialHost(NSString *host) {
  static NSArray<NSString *> *suffixes;
  static NSSet<NSString *> *exact;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    suffixes = @[
      @"tomtom.com", @"googleapis.com", @"google.com", @"gstatic.com", @"mapillary.com",
      @"facebook.com", @"fbcdn.net", @"yelp.com", @"tripadvisor.com", @"tripadvisor.fr",
      @"wmata.com", @"mobilitydatabase.org", @"transloc.com", @"apple-mapkit.com",
      @"ls.apple.com"
    ];
    exact = [NSSet setWithArray:@[ @"api-v3.mbta.com" ]];
  });
  if ([exact containsObject:host]) return YES;
  for (NSString *suffix in suffixes) {
    if ([host isEqualToString:suffix] || [host hasSuffix:[@"." stringByAppendingString:suffix]]) {
      return YES;
    }
  }
  return NO;
}

static BOOL PNGIsLoopback(NSString *host) {
  return [host isEqualToString:@"127.0.0.1"] || [host isEqualToString:@"localhost"] ||
         [host isEqualToString:@"::1"] || [host isEqualToString:@"[::1]"];
}

/// The mode in force for a request: offline relaxes to open during a user download.
static NSInteger PNGEffectiveMode(void) {
  NSInteger mode = gMode;
  if (mode == PNGModeOffline && gUserDownloads > 0) return PNGModeOpen;
  return mode;
}

static BOOL PNGShouldBlock(NSURL *url) {
  // HTTP only: WebSocket tasks cannot go through a URLProtocol (the mesh's
  // sockets are stopped from JS instead).
  NSString *scheme = url.scheme.lowercaseString;
  if (!([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"])) return NO;
  NSString *host = url.host.lowercaseString;
  if (host.length == 0 || PNGIsLoopback(host)) return NO;
#if DEBUG
  // Keep the Metro dev server reachable in debug builds.
  if (url.port.integerValue == 8081) return NO;
#endif
  switch (PNGEffectiveMode()) {
    case PNGModeOffline: return YES;
    case PNGModeOpen: return PNGIsCommercialHost(host);
    default: return NO;
  }
}

static void PNGNoteBlocked(NSURL *url) {
  NSInteger count = ++gBlocked;
  // First few in full, then one line per 50 so a blocked tile storm stays readable.
  if (count <= 20 || count % 50 == 0) {
    NSLog(@"[NetworkGate] blocked %@ (%@) — %ld blocked so far", url.host,
          PNGModeName(PNGEffectiveMode()), (long)count);
  }
}

@interface PolarisNetworkGateProtocol : NSURLProtocol
@end

@implementation PolarisNetworkGateProtocol

+ (BOOL)canInitWithRequest:(NSURLRequest *)request {
  if ([NSURLProtocol propertyForKey:kHandledKey inRequest:request]) return NO;
  return request.URL != nil && PNGShouldBlock(request.URL);
}

+ (BOOL)canInitWithTask:(NSURLSessionTask *)task {
  NSURLRequest *request = task.currentRequest ?: task.originalRequest;
  return request != nil && [self canInitWithRequest:request];
}

+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request {
  return request;
}

- (void)startLoading {
  PNGNoteBlocked(self.request.URL);
  NSError *error = [NSError
      errorWithDomain:NSURLErrorDomain
                 code:NSURLErrorNotConnectedToInternet
             userInfo:@{
               NSLocalizedDescriptionKey : @"Blocked by the network mode",
               NSURLErrorFailingURLErrorKey : self.request.URL ?: [NSNull null],
             }];
  [self.client URLProtocol:self didFailWithError:error];
}

- (void)stopLoading {
}

@end

#pragma mark - Session configuration swizzle

static NSURLSessionConfiguration *PNGWithGate(NSURLSessionConfiguration *config) {
  NSMutableArray *classes = [NSMutableArray arrayWithObject:[PolarisNetworkGateProtocol class]];
  for (Class cls in config.protocolClasses ?: @[]) {
    if (cls != [PolarisNetworkGateProtocol class]) [classes addObject:cls];
  }
  config.protocolClasses = classes;
  return config;
}

static NSURLSessionConfiguration *(*gOrigDefault)(id, SEL);
static NSURLSessionConfiguration *(*gOrigEphemeral)(id, SEL);

static NSURLSessionConfiguration *PNGDefaultConfiguration(id self, SEL _cmd) {
  return PNGWithGate(gOrigDefault(self, _cmd));
}

static NSURLSessionConfiguration *PNGEphemeralConfiguration(id self, SEL _cmd) {
  return PNGWithGate(gOrigEphemeral(self, _cmd));
}

static void PNGSwizzleClassMethod(SEL selector, IMP replacement, IMP *original) {
  Method method = class_getClassMethod([NSURLSessionConfiguration class], selector);
  if (!method) return;
  *original = method_setImplementation(method, replacement);
}

// Runs at image load, before main() and before any module creates a session.
// (Not +load: RCT_EXPORT_MODULE defines that one.)
__attribute__((constructor)) static void PNGInstall(void) {
  @autoreleasepool {
    gMode = PNGModeFromString([[NSUserDefaults standardUserDefaults] stringForKey:kModeKey]);
    PNGSwizzleClassMethod(@selector(defaultSessionConfiguration), (IMP)PNGDefaultConfiguration,
                          (IMP *)&gOrigDefault);
    PNGSwizzleClassMethod(@selector(ephemeralSessionConfiguration),
                          (IMP)PNGEphemeralConfiguration, (IMP *)&gOrigEphemeral);
    [NSURLProtocol registerClass:[PolarisNetworkGateProtocol class]];
    NSLog(@"[NetworkGate] mode %@ at launch", PNGModeName(gMode));
  }
}

@interface PolarisNetworkGate : NSObject <RCTBridgeModule>
@end

@implementation PolarisNetworkGate

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_EXPORT_METHOD(setMode : (NSString *)mode) {
  NSInteger next = PNGModeFromString(mode);
  gMode = next;
  [[NSUserDefaults standardUserDefaults] setObject:PNGModeName(next) forKey:kModeKey];
  NSLog(@"[NetworkGate] mode %@", PNGModeName(next));
}

RCT_EXPORT_METHOD(setUserDownloadActive : (BOOL)active) {
  if (active) {
    gUserDownloads++;
  } else if (gUserDownloads > 0) {
    gUserDownloads--;
  }
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(blockedCount) {
  return @(gBlocked);
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(currentMode) {
  return PNGModeName(gMode);
}

@end
