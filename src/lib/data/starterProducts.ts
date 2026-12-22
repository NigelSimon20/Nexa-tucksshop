// Round 2, Phase 6.7: a starter list of what a Zimbabwean tuck shop usually sells, so a new shop
// can add its products in a few taps. Prices are a starting point in US cents; the owner checks
// them (and the costs) before adding. Generic names: the owner renames to the brands they stock.

export interface StarterProduct {
  name: string;
  category: string;
  priceMinor: number;
  costMinor: number;
  unit?: string;
  decimalQty?: boolean;
}

export const STARTER_PRODUCTS: StarterProduct[] = [
  // Groceries
  { name: "Mealie-meal 10kg", category: "Groceries", priceMinor: 650, costMinor: 560 },
  { name: "Mealie-meal 5kg", category: "Groceries", priceMinor: 350, costMinor: 300 },
  { name: "Sugar 2kg", category: "Groceries", priceMinor: 250, costMinor: 205 },
  { name: "Rice 2kg", category: "Groceries", priceMinor: 250, costMinor: 200 },
  { name: "Cooking oil 2L", category: "Groceries", priceMinor: 450, costMinor: 380 },
  { name: "Cooking oil 750ml", category: "Groceries", priceMinor: 200, costMinor: 165 },
  { name: "Salt 1kg", category: "Groceries", priceMinor: 70, costMinor: 50 },
  { name: "Flour 2kg", category: "Groceries", priceMinor: 250, costMinor: 205 },
  { name: "Sugar beans 500g", category: "Groceries", priceMinor: 150, costMinor: 120 },
  { name: "Kapenta 100g", category: "Groceries", priceMinor: 150, costMinor: 110 },
  { name: "Soya mince 100g", category: "Groceries", priceMinor: 50, costMinor: 35 },
  { name: "Tea bags 100s", category: "Groceries", priceMinor: 200, costMinor: 160 },
  { name: "Peanut butter 375ml", category: "Groceries", priceMinor: 200, costMinor: 160 },
  { name: "Tomato sauce 700ml", category: "Groceries", priceMinor: 180, costMinor: 140 },
  { name: "Sugar (loose)", category: "Groceries", priceMinor: 130, costMinor: 105, unit: "kg", decimalQty: true },
  { name: "Eggs (each)", category: "Groceries", priceMinor: 15, costMinor: 11 },
  // Bakery
  { name: "Bread loaf", category: "Bakery", priceMinor: 100, costMinor: 85 },
  { name: "Buns (6)", category: "Bakery", priceMinor: 100, costMinor: 80 },
  { name: "Scones (each)", category: "Bakery", priceMinor: 20, costMinor: 12 },
  // Drinks
  { name: "Cola 300ml", category: "Drinks", priceMinor: 50, costMinor: 38 },
  { name: "Cola 2L", category: "Drinks", priceMinor: 200, costMinor: 160 },
  { name: "Orange cordial 2L", category: "Drinks", priceMinor: 350, costMinor: 290 },
  { name: "Mineral water 500ml", category: "Drinks", priceMinor: 50, costMinor: 33 },
  { name: "Maheu 500ml", category: "Drinks", priceMinor: 60, costMinor: 45 },
  { name: "Fresh milk 500ml", category: "Drinks", priceMinor: 80, costMinor: 62 },
  { name: "Freezit", category: "Drinks", priceMinor: 10, costMinor: 6 },
  // Snacks
  { name: "Maputi pack", category: "Snacks", priceMinor: 20, costMinor: 12 },
  { name: "Biscuits 150g", category: "Snacks", priceMinor: 60, costMinor: 45 },
  { name: "Sweets (each)", category: "Snacks", priceMinor: 5, costMinor: 3 },
  { name: "Crisps 30g", category: "Snacks", priceMinor: 30, costMinor: 20 },
  { name: "Chewing gum", category: "Snacks", priceMinor: 10, costMinor: 6 },
  // Household
  { name: "Matches (box)", category: "Household", priceMinor: 10, costMinor: 6 },
  { name: "Candles (each)", category: "Household", priceMinor: 25, costMinor: 17 },
  { name: "Washing powder 500g", category: "Household", priceMinor: 150, costMinor: 120 },
  { name: "Bar soap", category: "Household", priceMinor: 100, costMinor: 80 },
  { name: "Dishwashing liquid 750ml", category: "Household", priceMinor: 150, costMinor: 115 },
  { name: "Paraffin", category: "Household", priceMinor: 120, costMinor: 95, unit: "litre", decimalQty: true },
  { name: "Batteries AA (2)", category: "Household", priceMinor: 100, costMinor: 70 },
  // Toiletries
  { name: "Bath soap", category: "Toiletries", priceMinor: 80, costMinor: 60 },
  { name: "Petroleum jelly 250ml", category: "Toiletries", priceMinor: 150, costMinor: 115 },
  { name: "Toothpaste 100ml", category: "Toiletries", priceMinor: 120, costMinor: 90 },
  { name: "Toilet paper (roll)", category: "Toiletries", priceMinor: 50, costMinor: 35 },
  { name: "Sanitary pads", category: "Toiletries", priceMinor: 150, costMinor: 115 },
];
