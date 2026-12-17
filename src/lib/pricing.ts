export type TokenPackage = {
  slug: string;
  name: string;
  tokens: number;
  priceCents: number;
  currency: string;
  popular?: boolean;
};

export const TOKEN_PACKAGES: TokenPackage[] = [
  {
    slug: "starter-20",
    name: "Pack Inicial",
    tokens: 20,
    priceCents: 490,
    currency: "EUR",
  },
  {
    slug: "creator-60",
    name: "Pack Criador",
    tokens: 60,
    priceCents: 1190,
    currency: "EUR",
    popular: true,
  },
  {
    slug: "pro-150",
    name: "Pack Pro",
    tokens: 150,
    priceCents: 2490,
    currency: "EUR",
  },
];

export const EXPORT_COST_TOKENS = 1;
export const EXPORT_AND_PUBLISH_COST_TOKENS = 2;

export function formatPrice(priceCents: number, currency = "EUR"): string {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency,
  }).format(priceCents / 100);
}