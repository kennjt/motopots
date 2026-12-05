const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

if (!supabaseUrl || !supabasePublishableKey) {
  const missing = [
    !supabaseUrl && "VITE_SUPABASE_URL",
    !supabasePublishableKey && "VITE_SUPABASE_PUBLISHABLE_KEY",
  ].filter(Boolean);
  throw new Error(
    `Missing ${missing.join(" and ")}. Set them in the project-root .env.local using the Supabase Project URL and publishable key (or legacy anon key). Never use a service_role key in the browser.`,
  );
}

let parsedUrl;
try {
  parsedUrl = new URL(supabaseUrl);
} catch {
  throw new Error("VITE_SUPABASE_URL must be a valid Supabase project URL.");
}

if (!["https:", "http:"].includes(parsedUrl.protocol) || !parsedUrl.host) {
  throw new Error("VITE_SUPABASE_URL must use a valid HTTP or HTTPS project URL.");
}

export const SUPABASE_URL = supabaseUrl.replace(/\/+$/, "");
export const SUPABASE_PUBLISHABLE_KEY = supabasePublishableKey;
