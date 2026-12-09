/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        uleam: { 50: '#eef4fb', 100: '#d6e4f5', 200: '#adc9eb', 300: '#84addf',400: '#4f86c6', 500: '#1f5fa8', 600: '#174d8c', 700: '#123d70', 800: '#0d2d53', 900: '#091f3a', 950: '#06152a' },
        legacy: '#b45309',
        nuevo: '#047857',
      },
      // Inter se distribuye con el frontend (@fontsource-variable/inter): mismo aspecto en Windows, macOS y Linux, sin CDN.
      fontFamily: { sans: ['"Inter Variable"', '"Inter"', 'system-ui', 'Segoe UI', 'Roboto', 'sans-serif'] },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 1px 3px rgba(15, 23, 42, 0.03)',
        'card-hover': '0 4px 12px -2px rgba(15, 45, 83, 0.10), 0 2px 4px -2px rgba(15, 45, 83, 0.06)',
        pop: '0 12px 32px -8px rgba(9, 31, 58, 0.28)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'none' } },
      },
      animation: {
        'fade-in': 'fade-in 220ms cubic-bezier(0.2, 0, 0, 1) both',
      },
    },
  },
  plugins: [],
};
