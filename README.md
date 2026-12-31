# 3D Scanner

## Firebase Authentication setup

1. Create a Firebase project and register a web app.
2. In Firebase Console, enable **Email/Password** and **Google** under Authentication providers. Add the app's local and deployed hostnames to **Authorized domains**.
3. Copy `.env.example` to `.env.local` and fill in the web app's `apiKey`, `authDomain`, `projectId`, and `appId`.
4. Restart the Vite dev server after changing environment variables.

The app requires a signed-in Firebase user to access the scanner. Create accounts with email/password from the sign-in screen or continue with Google. Project and scan data remain in this browser's local storage; authentication does not sync data between devices.

Firebase web configuration is included in client-side code and is not a private credential. Do not put service account keys or other private secrets in `VITE_*` variables.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is enabled on this template. See [this documentation](https://react.dev/learn/react-compiler) for more information.

Note: This will impact Vite dev & build performances.
You can also try [the experimental native React Compiler support in plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md#rust-react-compiler) by using `compiler: true` in the plugin options instead of using the Babel plugin.

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
