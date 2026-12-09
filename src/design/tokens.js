// Generated from shared/design/tokens.json — do not edit by hand.
export const tokens = {
  "$schema": "./tokens.schema.json",
  "name": "Replayable design tokens",
  "version": "2.0.0",
  "brand": {
    "50": "#f4f3ff",
    "100": "#ebe9ff",
    "200": "#d8d4ff",
    "300": "#b9b0ff",
    "400": "#9385ff",
    "500": "#7362ff",
    "600": "#5b47f2",
    "700": "#4a36d6",
    "800": "#3c2cac",
    "900": "#2e2483",
    "950": "#1b154f"
  },
  "neutral": {
    "0": "#ffffff",
    "50": "#fafafa",
    "100": "#f4f4f5",
    "200": "#e4e4e7",
    "300": "#d4d4d8",
    "400": "#a1a1aa",
    "500": "#71717a",
    "600": "#52525b",
    "700": "#3f3f46",
    "800": "#27272a",
    "900": "#18181b",
    "950": "#09090b"
  },
  "status": {
    "success": {
      "fg": "#047857",
      "bg": "#ecfdf5",
      "border": "#a7f3d0",
      "solid": "#10b981",
      "dark": {
        "fg": "#34d399",
        "bg": "#052e22",
        "border": "#065f46"
      }
    },
    "warning": {
      "fg": "#b45309",
      "bg": "#fffbeb",
      "border": "#fde68a",
      "solid": "#f59e0b",
      "dark": {
        "fg": "#fbbf24",
        "bg": "#2d1f05",
        "border": "#78350f"
      }
    },
    "danger": {
      "fg": "#be123c",
      "bg": "#fff1f2",
      "border": "#fecdd3",
      "solid": "#e11d48",
      "dark": {
        "fg": "#fb7185",
        "bg": "#33060f",
        "border": "#881337"
      }
    },
    "info": {
      "fg": "#0369a1",
      "bg": "#f0f9ff",
      "border": "#bae6fd",
      "solid": "#0ea5e9",
      "dark": {
        "fg": "#38bdf8",
        "bg": "#04233a",
        "border": "#075985"
      }
    },
    "recording": "#f43f5e"
  },
  "step": {
    "navigate": "neutral",
    "click": "info",
    "fill": "success",
    "select": "success",
    "wait": "neutral",
    "drag": "brand",
    "drag-offset": "brand",
    "assert": "warning",
    "network": "info",
    "visual": "brand",
    "spacing": "warning",
    "storage": "neutral",
    "tab": "info"
  },
  "font": {
    "sans": "\"Inter Variable\", Inter, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif",
    "mono": "ui-monospace, \"SF Mono\", \"JetBrains Mono\", Menlo, Consolas, monospace",
    "size": {
      "xs": "11px",
      "sm": "12px",
      "md": "13px",
      "base": "14px",
      "lg": "16px",
      "xl": "20px",
      "2xl": "24px",
      "3xl": "30px"
    },
    "weight": {
      "regular": 400,
      "medium": 500,
      "semibold": 600,
      "bold": 700
    },
    "leading": {
      "tight": 1.25,
      "normal": 1.5
    }
  },
  "space": {
    "1": "4px",
    "2": "8px",
    "3": "12px",
    "4": "16px",
    "5": "20px",
    "6": "24px",
    "8": "32px",
    "10": "40px"
  },
  "radius": {
    "sm": "6px",
    "md": "8px",
    "lg": "12px",
    "xl": "16px",
    "pill": "999px"
  },
  "shadow": {
    "sm": "0 1px 2px rgba(9, 9, 11, 0.05)",
    "md": "0 1px 2px rgba(9, 9, 11, 0.04), 0 6px 16px -6px rgba(9, 9, 11, 0.10)",
    "lg": "0 2px 6px rgba(9, 9, 11, 0.05), 0 24px 48px -16px rgba(9, 9, 11, 0.22)",
    "overlay": "0 12px 32px -8px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.08)"
  },
  "focus": {
    "ring": "0 0 0 3px rgba(91, 71, 242, 0.32)"
  },
  "zIndex": {
    "overlayRoot": 2147483647,
    "panel": 2147483646,
    "highlight": 2147483645,
    "pick": 2147483644
  },
  "surface": {
    "light": {
      "bg": "#fafafa",
      "card": "#ffffff",
      "raised": "#f4f4f5",
      "border": "#e4e4e7",
      "borderStrong": "#d4d4d8",
      "text": "#09090b",
      "textMuted": "#5f5f69",
      "textSubtle": "#9a9aa3",
      "inverse": "#09090b"
    },
    "dark": {
      "bg": "#09090b",
      "card": "#111113",
      "raised": "#19191c",
      "border": "#232327",
      "borderStrong": "#33333a",
      "text": "#f4f4f5",
      "textMuted": "#a1a1aa",
      "textSubtle": "#71717a",
      "inverse": "#fafafa"
    }
  },
  "brandDark": {
    "50": "#17143a",
    "100": "#1e1950",
    "200": "#2b2470",
    "300": "#3d3399",
    "600": "#6b59ff",
    "700": "#b4aaff",
    "800": "#d2ccff",
    "900": "#e6e2ff"
  },
  "accent": {
    "light": {
      "hover": "#4a36d6",
      "glow": "rgba(91, 71, 242, 0.16)"
    },
    "dark": {
      "hover": "#7d6dff",
      "glow": "rgba(115, 98, 255, 0.22)"
    }
  }
};
export const brand = tokens.brand;
export const neutral = tokens.neutral;
export const status = tokens.status;
export const surface = tokens.surface;
export const font = tokens.font;
export const radius = tokens.radius;
export const shadow = tokens.shadow;
export const space = tokens.space;
export const zIndex = tokens.zIndex;
export const focusRing = tokens.focus.ring;
export default tokens;
