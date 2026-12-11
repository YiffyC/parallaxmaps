import { resolveSearchCategories } from '../../src/services/poi/categoryResolver';
import { normalizeSearchText, parseSearchQuery } from '../../src/services/search/queryParser';

const categoriesOf = (query: string) => resolveSearchCategories(normalizeSearchText(query));

describe('French category words', () => {
  it.each([
    ['boulangerie', 'bakery'],
    ['pâtisserie', 'bakery'],
    ['pharmacie', 'pharmacy'],
    ['pharmacies', 'pharmacy'],
    ['station-service', 'gas_station'],
    ['station essence', 'gas_station'],
    ['borne de recharge', 'ev_charging'],
    ['supermarché', 'supermarket'],
    ['hôpital', 'hospital'],
    ['distributeur de billets', 'atm'],
    ['gare', 'train_station'],
    ['mairie', 'government'],
  ])('%s → %s', (query, category) => {
    expect(categoriesOf(query)).toContain(category);
  });

  it('reads French modifiers as intent', () => {
    expect(categoriesOf('meilleure boulangerie')).toEqual(['bakery']);
    const parsed = parseSearchQuery('pharmacie ouverte maintenant');
    expect(parsed.wantsOpenNow).toBe(true);
    expect(parsed.categories).toEqual(['pharmacy']);
    expect(parseSearchQuery('boulangerie près de moi').wantsNearMe).toBe(true);
    expect(parseSearchQuery('restaurant pas cher').wantsCheap).toBe(true);
  });

  it('keeps a named place a name search ("gare de nevers")', () => {
    expect(categoriesOf('gare de nevers')).toBeNull();
  });

  it('leaves English vocabulary unchanged', () => {
    expect(categoriesOf('coffee')).toEqual(['cafe']);
    expect(categoriesOf('bakery')).toEqual(['bakery']);
  });
});
