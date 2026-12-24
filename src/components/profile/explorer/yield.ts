/** Rental yield arithmetic for the calculator card. All money is per month but the price. */
export interface YieldInput {
  price: number;
  rent: number;
  /** The housing company's monthly maintenance charge. */
  charge: number;
  /** Share of the year the home stands empty, percent. */
  vacancy: number;
  /** Transfer tax on the price, percent. */
  tax: number;
}

/** A year's rent as a percentage of the price (the map layer's figure), or null. */
export const grossYield = ({ price, rent }: Pick<YieldInput, 'price' | 'rent'>): number | null =>
  price > 0 && rent > 0 ? (100 * 12 * rent) / price : null;

/** What is left of a year's rent after empty months and the charge, which runs in them too. */
export const netIncome = ({ rent, charge, vacancy }: YieldInput): number => 12 * (rent * (1 - vacancy / 100) - charge);

/** That income as a percentage of what the home cost to buy, tax included; or null. */
export const netYield = (i: YieldInput): number | null =>
  i.price > 0 && i.rent > 0 ? (100 * netIncome(i)) / (i.price * (1 + i.tax / 100)) : null;
