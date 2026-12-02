-- Storefront photo sections: "La experiencia" and "Galería".
--
-- `StoreTheme` gains two groups, `experience` (title, text, up to 4 photos)
-- and `gallery` (title, up to 12 photos), each photo being `{ url, alt }`.
-- Both sections are opt-in, so no stored theme changes: `normalizeTheme`
-- (lib/theme.ts) fills the missing groups with their defaults at read time,
-- and the editor writes them back on the next save. This migration only
-- keeps the column default in step with `DEFAULT_STORE_THEME`, so a new
-- store is created with the complete shape.
--
-- Only a column default changes: no row is rewritten, no lock is held
-- beyond the catalogue update. Undo: supabase/rollbacks/
-- 20261202000100_store_theme_photo_sections.down.sql.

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
    "experience": { "title": "La experiencia", "text": "", "images": [] },
    "gallery": { "title": "Galería", "images": [] },
    "social": { "instagram": null, "tiktok": null, "facebook": null, "whatsapp": false },
    "footer": { "text": null, "showMap": true, "showSchedule": true },
    "motion": "full",
    "customCss": null
  }'::jsonb;
