/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/renderer/**/*.{html,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#161b22',
        sidebar: '#1d242e',
        surface: '#232c38',
        surfaceHover: '#2b3544',
        borderSubtle: '#2d3746'
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['Cascadia Code', 'JetBrains Mono', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
}
