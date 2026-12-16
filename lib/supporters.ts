export type Supporter = {
  name: string;
  url: string;
  logo: string;
  alt: string;
  tier: "main" | "partner" | "supporter";
};

/** Reserved for a future contact address. The public page does not link to it. */
export const SUPPORT_EMAIL = "";

export const SUPPORTERS: readonly Supporter[] = [
  {
    name: "Weltix",
    alt: "Weltix",
    url: "https://weltix.tech",
    logo: "/supporters/weltix.png",
    tier: "main",
  },
];

export function supportersByTier(tier: Supporter["tier"]): Supporter[] {
  return SUPPORTERS.filter((item) => item.tier === tier);
}
