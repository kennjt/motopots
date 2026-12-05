# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is enabled on this template. See [this documentation](https://react.dev/learn/react-compiler) for more information.

Note: This will impact Vite dev & build performances.
You can also try [the experimental native React Compiler support in plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md#rust-react-compiler) by using `compiler: true` in the plugin options instead of using the Babel plugin.

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Sales records

The Admin Sales Reports page reads saved records from `public.sales_records`
through the authenticated Supabase client. The database trigger remains
responsible for writing sales rows; the browser never inserts them. Existing
RLS policies must restrict report reads to authorized employees. Financial
calculations preserve the validation rules in `financialCalculations.js` and
show unverified amounts as unavailable rather than assuming zero.

No database migration is included for this integration. Confirm the existing
sales table, trigger, and employee read policy in the target Supabase project
before deployment. Run the application checks with `npm test` and
`npm run lint`.

For local development, copy `.env.example` to `.env.local` and set
`VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from Supabase Dashboard
> Project Settings > API. A publishable key or legacy anon key is appropriate
for the browser; never put a `service_role` key in a Vite environment variable.
