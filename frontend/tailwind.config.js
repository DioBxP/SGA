/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        uleam: { 50: '#eef4fb', 100: '#d6e4f5', 200: '#adc9eb', 500: '#1f5fa8', 600: '#174d8c', 700: '#123d70', 800: '#0d2d53', 900: '#091f3a' },
        legacy: '#b45309',
        nuevo: '#047857',
      },
      fontFamily: { sans: ['"Inter"', 'system-ui', 'Segoe UI', 'Roboto', 'sans-serif'] },
    },
  },
  plugins: [],
};
