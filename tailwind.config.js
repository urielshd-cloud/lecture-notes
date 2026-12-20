/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'media',
  theme: {
    extend: {
      fontFamily: { sans: ['Heebo', 'Assistant', 'Arial', 'sans-serif'] },
      colors: {
        ink: { DEFAULT: '#14213d', soft: '#3b4a6b' },
        brand: { 50: '#eef4ff', 100: '#dbe7ff', 500: '#2f5bea', 600: '#2448c7', 700: '#1c389c' },
        rec: '#e5383b',
      },
    },
  },
  plugins: [],
};
