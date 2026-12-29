import type { Config } from "tailwindcss";

export default {
  // NOTE (tailwind-v4): darkMode + theme tokens are consumed via the legacy
  // @config bridge in client/styles/global-body-p0.css. Keyframes/animations
  // are duplicated as plain CSS in global-body-p2.css for the v4 pipeline.
  content: ["./client/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      screens: {
        tablet: "810px",
        desktop: "1200px",
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
        deepmind: {
          blue: "hsl(var(--deepmind-blue))",
          "light-blue": "hsl(var(--deepmind-light-blue))",
          gray: "hsl(var(--deepmind-gray))",
          "light-gray": "hsl(var(--deepmind-light-gray))",
        },
        mint: {
          green: "hsl(var(--mint-green))",
          neon: "hsl(var(--mint-neon))",
          light: "hsl(var(--mint-light))",
          dark: "hsl(var(--mint-dark))",
          accent: "hsl(var(--mint-accent))",
        },
        success: "hsl(var(--success))",
        warning: "hsl(var(--warning))",
        feex: {
          void: "#030508",
          obsidian: "#0A0E17",
          surface: "#121826",
          border: "rgba(30, 41, 59, 0.8)",
          cyan: {
            DEFAULT: "#00F5D4",
            glow: "rgba(0, 245, 212, 0.35)",
            dim: "#009688",
            electric: "#00F2FE",
          },
          azure: {
            DEFAULT: "#0066FF",
            glow: "rgba(0, 102, 255, 0.35)",
          },
          violet: {
            DEFAULT: "#7B2CBF",
            glow: "rgba(123, 44, 191, 0.4)",
            deep: "#8A2BE2",
          },
          emerald: {
            DEFAULT: "#00FFA3",
            glow: "rgba(0, 255, 163, 0.35)",
          },
          amber: {
            DEFAULT: "#FFB800",
            dim: "rgba(255, 184, 0, 0.15)",
          },
          crimson: "#FF0055",
        },
        panel: "#090a0f",
        yellow: "#facc15",
        unkey: {
          bg: "#040406",
          panel: "#090a0f",
          cyan: "#06b6d4",
          yellow: "#facc15",
        },
        gray: {
          8: "#141416",
          12: "#1c1c1e",
          20: "#2e3038",
          30: "#464850",
          40: "#646670",
          60: "#9496a0",
          70: "#bababa",
          80: "#d1d1d6",
          90: "#e5e5ea",
          94: "#f2f2f7",
        },
      },
      spacing: {
        "1.75": "0.4375rem",
        "2.5": "0.625rem",
        "5.5": "1.375rem",
        "6.5": "1.625rem",
        "6.75": "1.6875rem",
        "7.5": "1.875rem",
        "8.5": "2.125rem",
        "9.5": "2.375rem",
        "10.5": "2.625rem",
        "12.75": "3.1875rem",
        "13.5": "3.375rem",
        "14.5": "3.625rem",
        "20.75": "5.1875rem",
        "26": "6.5rem",
        "27.5": "6.875rem",
        "30": "7.5rem",
        "34.25": "8.5625rem",
        "35": "8.75rem",
        "37": "9.25rem",
        "42.5": "10.625rem",
        "45": "11.25rem",
        "45.75": "11.4375rem",
        "46.75": "11.6875rem",
        "50": "12.5rem",
        "51": "12.75rem",
        "57.25": "14.3125rem",
        "65": "16.25rem",
        "70": "17.5rem",
        "72": "18rem",
        "80": "20rem",
        "82.5": "20.625rem",
        "85": "21.25rem",
        "88": "22rem",
        "90": "22.5rem",
        "91": "22.75rem",
        "91.5": "22.875rem",
        "93.75": "23.4375rem",
        "95": "23.75rem",
        "96": "24rem",
        "100": "25rem",
        "104": "26rem",
        "107.25": "26.8125rem",
        "114": "28.5rem",
        "120": "30rem",
        "126": "31.5rem",
        "130": "32.5rem",
        "132": "33rem",
        "132.75": "33.1875rem",
        "136": "34rem",
        "140": "35rem",
        "144": "36rem",
        "150": "37.5rem",
        "157": "39.25rem",
        "158": "39.5rem",
        "160": "40rem",
        "162.75": "40.6875rem",
        "165": "41.25rem",
        "176": "44rem",
        "240": "60rem",
        "248": "62rem",
      },
      maxWidth: {
        "132.75": "33.1875rem",
        "144": "36rem",
        "176": "44rem",
      },
      fontFamily: {
        // Body/UI sans — loaded faces only (index.html). Geist Mono/Inter/
        // Plus Jakarta Sans were never loaded; see docs/DESIGN_TOKENS.md.
        sans: ["'Google Sans'", "'Space Grotesk'", "system-ui", "-apple-system", "BlinkMacSystemFont", "sans-serif"],
        display: ["'Space Grotesk'", "'Google Sans'", "system-ui", "-apple-system", "sans-serif"],
        // Rajdhani stays HUD-scoped in CSS; JetBrains Mono is the loaded mono.
        mono: ["'JetBrains Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      transitionTimingFunction: {
        "custom-out": "cubic-bezier(0.215, 0.61, 0.355, 1)",
        "custom-in-out": "cubic-bezier(0.645, 0.045, 0.355, 1)",
        "custom-spring": "cubic-bezier(0.34, 1.56, 0.64, 1)",
      },
      boxShadow: {
        "token-sm": "0 1px 2px hsla(0, 0%, 0%, 0.05)",
        "token-md": "0 4px 12px hsla(0, 0%, 0%, 0.08)",
        "token-lg": "0 8px 24px hsla(0, 0%, 0%, 0.12)",
        "feex-hud": "0 0 24px -4px rgba(0, 245, 212, 0.12), inset 0 1px 0 0 rgba(255, 255, 255, 0.08)",
        "feex-neon": "0 0 16px rgba(0, 245, 212, 0.45)",
        "feex-glow-emerald": "0 0 25px -5px rgba(0, 255, 163, 0.3)",
        "feex-glow-violet": "0 0 25px -5px rgba(123, 44, 191, 0.35)",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: {
            height: "0",
          },
          to: {
            height: "var(--radix-accordion-content-height)",
          },
        },
        "accordion-up": {
          from: {
            height: "var(--radix-accordion-content-height)",
          },
          to: {
            height: "0",
          },
        },
        shimmer: {
          "100%": {
            transform: "translateX(100%)",
          },
        },
        marquee: {
          "0%": { transform: "translateX(0)" },
          "100%": { transform: "translateX(-50%)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        shimmer: "shimmer 2s infinite",
        marquee: "marquee 30s linear infinite",
      },
    },
  },
  // NOTE (tailwind-v4): animations come from the `tw-animate-css` CSS import
  // in client/styles/global-body-p0.css. No JS plugin required.
  plugins: [],
} satisfies Config;
