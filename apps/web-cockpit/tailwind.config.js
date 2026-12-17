/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-geist)", "var(--font-jakarta)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "monospace"],
      },
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        card: "var(--card)",
        border: "var(--border)",
        sidebar: "var(--sidebar)",
        primary: "var(--primary)",
        commerce: {
          orange: "rgb(var(--primary-rgb) / <alpha-value>)",
          emerald: "#047857",
        },
      },
    },
  },
  plugins: [],
};
