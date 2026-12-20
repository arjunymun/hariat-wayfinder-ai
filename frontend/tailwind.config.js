/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "monospace"],
      },
      colors: {
        harbour: "#0F172A",
        deck: "#1E293B",
        beacon: "#F8FAFC",
        route: "#38BDF8",
        verified: "#10B981",
        caution: "#F59E0B",
      },
    },
  },
  plugins: [],
};
