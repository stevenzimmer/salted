import { defineQuery } from "next-sanity";

export const GLOBAL_QUERY = defineQuery(`{
  "settings": *[_type == "siteSettings" && _id == "siteSettings"][0],
  "commerce": *[_type == "commerceCopy" && _id == "commerceCopy"][0],
  "products": *[_type == "product" && active == true] | order(displayOrder asc, _id asc)
}`);
export const HOME_QUERY = defineQuery(`{
  "page": *[_type == "homepage" && _id == "homepage"][0]{..., "recipes": featuredRecipes[]->, "reviews": featuredReviews[]->}
}`);
export const RECIPES_QUERY = defineQuery(
  `*[_type == "recipe" && active == true] | order(displayOrder asc, _id asc)`,
);
export const RECIPE_QUERY = defineQuery(
  `*[_type == "recipe" && active == true && slug.current == $slug][0]`,
);
export const PRODUCT_QUERY = defineQuery(
  `*[_type == "product" && slug.current == $slug][0]{..., "categoryTitle": category->title}`,
);
export const ABOUT_QUERY = defineQuery(
  `*[_type == "aboutPage" && _id == "aboutPage"][0]`,
);
export const PICKUP_QUERY = defineQuery(
  `*[_type == "pickupPage" && _id == "pickupPage"][0]`,
);
export const SPECIAL_ORDERS_QUERY = defineQuery(
  `*[_type == "specialOrdersPage" && _id == "specialOrdersPage"][0]`,
);
export const STORAGE_QUERY = defineQuery(
  `*[_type == "storageHeatingPage" && _id == "storageHeatingPage"][0]`,
);
export const LINKS_QUERY = defineQuery(
  `*[_type == "linksPage" && _id == "linksPage"][0]`,
);
export const RECIPES_PAGE_QUERY = defineQuery(
  `*[_type == "recipesPage" && _id == "recipesPage"][0]`,
);
export const PRIVACY_QUERY = defineQuery(
  `*[_type == "privacyPage" && _id == "privacyPage"][0]`,
);
export const TERMS_QUERY = defineQuery(
  `*[_type == "termsPage" && _id == "termsPage"][0]`,
);

// Commerce always executes these against published documents without CDN/cache.
export const COMMERCE_CATALOG_QUERY = defineQuery(
  `*[_type == "product"]{_id, id, active, displayName, "categoryId": category._ref, variants[]{id, active, label, price}}`,
);
export const MARKETING_CONSENT_QUERY = defineQuery(
  `*[_type == "commerceCopy" && _id == "commerceCopy"][0].marketingConsent.label`,
);
export const MONTHLY_OWNER_IMAGE_QUERY = defineQuery(
  `*[_type == "product" && id == $productId][0...2]{"url": image.asset->url}`,
);
export const ORDER_EMAIL_QUERY = defineQuery(
  `*[_type == "commerceCopy" && _id == "commerceCopy"][0]{orderEmail, "pickupGuidance": checkout.pickupGuidance}`,
);
export const PICKUP_CALENDAR_QUERY = defineQuery(
  `*[_type == "pickupPage" && _id == "pickupPage"][0]{blackoutDates, extraPickupDates}`,
);

export const SEARCH_SETTINGS_QUERY = defineQuery(
  `*[_type == "siteSettings" && _id == "siteSettings"][0]{seo, searchBusiness, brand, contact}`,
);
export const SEARCH_SITEMAP_DETAILS_QUERY = defineQuery(`{
  "products": *[_type == "product" && defined(slug.current) && (active == true || keepUnavailableIndexed == true)]{
    _updatedAt, slug, id, active, keepUnavailableIndexed, displayName, category, tier, "seo": seo{noIndex}
  },
  "recipes": *[_type == "recipe" && active == true && defined(slug.current)]{
    _updatedAt, slug, active, displayTitle, "seo": seo{noIndex}
  }
}`);
