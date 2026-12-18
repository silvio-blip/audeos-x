export type TokenPackageFeature = {
  text: string;
  accent?: boolean;
};

export type TokenPackage = {
  slug: string;
  name: string;
  audience: string;
  tokens: number;
  priceCents: number;
  currency: string;
  unitPriceLabel: string;
  savingsLabel?: string;
  badgeLabel?: string;
  ctaLabel: string;
  popular?: boolean;
  features: TokenPackageFeature[];
};

export const TOKEN_PACKAGES: TokenPackage[] = [
  {
    slug: "starter-20",
    name: "Pack Inicial",
    audience: "Para experimentar e lançar",
    tokens: 20,
    priceCents: 490,
    currency: "EUR",
    unitPriceLabel: "0,25 € / token",
    ctaLabel: "Começar com Inicial",
    features: [
      { text: "Até 20 exportações de vídeo" },
      { text: "Até 10 envios diretos para TikTok" },
      { text: "Todos os presets e efeitos visuais" },
      { text: "Saldo sem validade na conta" },
    ],
  },
  {
    slug: "creator-60",
    name: "Pack Criador",
    audience: "Ideal para DJs e criadores ativos",
    tokens: 60,
    priceCents: 1190,
    currency: "EUR",
    unitPriceLabel: "0,20 € / token",
    savingsLabel: "Poupa 19%",
    badgeLabel: "Mais Popular · Melhor Escolha",
    ctaLabel: "Escolher Pack Criador",
    popular: true,
    features: [
      { text: "Até 60 exportações de vídeo", accent: true },
      { text: "Até 30 publicações diretas no TikTok", accent: true },
      { text: "Equilíbrio ideal entre volume e custo" },
      { text: "Pagamento único, sem validade" },
    ],
  },
  {
    slug: "pro-150",
    name: "Pack Pro",
    audience: "Para produtoras e ritmo diário",
    tokens: 150,
    priceCents: 2490,
    currency: "EUR",
    unitPriceLabel: "0,17 € / token",
    savingsLabel: "Poupa 32%",
    ctaLabel: "Escolher Pack Pro",
    features: [
      { text: "Até 150 exportações de vídeo", accent: true },
      { text: "Até 75 publicações diretas no TikTok" },
      { text: "Menor custo por vídeo exportado" },
      { text: "Saldo acumulado sem mensalidade" },
    ],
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