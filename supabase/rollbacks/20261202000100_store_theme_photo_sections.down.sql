-- Undoes 20261202000100_store_theme_photo_sections.sql: the column default goes
-- back to the shape without `experience` and `gallery`. Stored themes are
-- untouched either way; `normalizeTheme` drops or fills those groups on read.
set lock_timeout = '3s';

alter table public.stores
  alter column theme set default '{
    "mode": "light",
    "logoUrl": null,
    "primary": "#C2410C",
    "onPrimary": "#FFFFFF",
    "secondary": "#7C2D12",
    "accent": "#F59E0B",
    "background": "#FBF8F3",
    "surface": "#FFFFFF",
    "text": "#1C1917",
    "gradient": { "enabled": false, "from": "#C2410C", "to": "#F59E0B", "angle": 135 },
    "pattern": "none",
    "patternOpacity": 0.06,
    "fontDisplay": "Fraunces",
    "fontBody": "Inter",
    "headingWeight": 700,
    "headingCase": "normal",
    "letterSpacing": "normal",
    "radius": 20,
    "buttonStyle": "pill",
    "density": "comfortable",
    "cardStyle": "elevated",
    "imageRatio": "4:3",
    "imageShape": "rounded",
    "banner": { "imageUrl": null, "overlayOpacity": 0.35, "layout": "full" },
    "hero": {
      "align": "left",
      "showLogo": true,
      "logoSize": "md",
      "tagline": null,
      "showRating": true,
      "showEta": true,
      "showSchedule": true,
      "ctaLabel": null,
      "videoUrl": null
    },
    "menuLayout": "grid",
    "categoryNav": "chips",
    "productHover": "lift",
    "showPrices": "always",
    "badges": { "newDays": 14, "popularEnabled": true, "style": "soft" },
    "sectionOrder": ["hero", "featured", "menu", "reviews", "info"],
    "featured": { "title": "Destacados", "productIds": [], "layout": "carousel" },
    "story": { "enabled": false, "title": "Nuestra historia", "text": "", "imageUrl": null },
    "social": { "instagram": null, "tiktok": null, "facebook": null, "whatsapp": false },
    "footer": { "text": null, "showMap": true, "showSchedule": true },
    "motion": "full",
    "customCss": null
  }'::jsonb;

reset lock_timeout;
