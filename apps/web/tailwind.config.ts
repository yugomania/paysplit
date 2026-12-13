import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#ebf6fe',
          100: '#d6edfd',
          500: '#33a7f5',
          600: '#1d93e2',
          700: '#1576b8',
          900: '#0f324a',
        },
        accent: {
          50: '#fff5eb',
          500: '#ff9538',
          600: '#e67e22',
        },
        ink: {
          DEFAULT: '#131927',
          charcoal: '#171918',
          muted: '#464646',
          subtle: '#667085',
        },
        surface: {
          DEFAULT: '#ffffff',
          muted: '#f9f9f9',
          warm: '#faf9f6',
          border: '#e2e3de',
          divider: '#e4e7ec',
        },
        success: {
          DEFAULT: '#589e67',
          bg: '#eef5f0',
          bright: '#0f9523',
        },
        danger: {
          DEFAULT: '#af4b4b',
          bg: '#f7eded',
          alert: '#e65d48',
        },
      },
      borderRadius: {
        sm: '12px',
        xl: '24px',
      },
      boxShadow: {
        xs: '0px 1px 2px 0px rgba(16, 24, 40, 0.05)',
        modal: '0px 8px 8px -4px rgba(16, 24, 40, 0.04), 0px 20px 24px -4px rgba(16, 24, 40, 0.10)',
      },
    },
  },
  plugins: [],
};

export default config;
