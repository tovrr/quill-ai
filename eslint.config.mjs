import nextConfig from "eslint-config-next";

const eslintConfig = [
  ...nextConfig,
  {
    ignores: ["node_modules/**", "mobile/node_modules/**", "mobile/android/**"],
  },
];

export default eslintConfig;
