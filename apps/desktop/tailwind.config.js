/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // 深色工作台配色（Nord 系）
        ink: {
          950: '#12141c',
          900: '#171a24',
          850: '#1c202c',
          800: '#232838',
          700: '#2e3448',
          600: '#3b4258',
          400: '#6b7590',
          300: '#9aa3b8',
          200: '#c3cad9',
          100: '#e6e9f0',
        },
        accent: {
          500: '#5e81f4',
          400: '#7c98f6',
          600: '#4a6ce0',
        },
      },
    },
  },
  plugins: [],
};
