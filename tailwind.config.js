module.exports = {
  content: ["./src/**/*.{html,js,ts,jsx,tsx}"],
  corePlugins: { preflight: true },
  theme: {
    extend: {
      colors: {
        "zero-flashaccentblue": "var(--zero-flashaccentblue)",
        "zero-flashactionorange": "var(--zero-flashactionorange)",
        "zero-flashbordersubtle": "var(--zero-flashbordersubtle)",
        "zero-flashfeedbacksuccess": "var(--zero-flashfeedbacksuccess)",
        "zero-flashtextprimary": "var(--zero-flashtextprimary)",
        "zero-flashtextsecondary": "var(--zero-flashtextsecondary)",
      },
      fontFamily: {
        "zero-flash-body-small": "var(--zero-flash-body-small-font-family)",
        "zero-flash-caption-default":
          "var(--zero-flash-caption-default-font-family)",
        "zero-flash-heading-card": "var(--zero-flash-heading-card-font-family)",
        "zero-flash-heading-mobile":
          "var(--zero-flash-heading-mobile-font-family)",
        "zero-flash-heading-page": "var(--zero-flash-heading-page-font-family)",
        "zero-flash-heading-section":
          "var(--zero-flash-heading-section-font-family)",
        "zero-flash-label-medium": "var(--zero-flash-label-medium-font-family)",
      },
    },
  },
  plugins: [],
};