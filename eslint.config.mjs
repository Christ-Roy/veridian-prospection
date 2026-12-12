import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// eslint-config-next 16 est une config plate native : FlatCompat (eslintrc) ne sérialise plus son plugin react.
const eslintConfig = [
  { ignores: ["src/generated/**", "src/**/_archived/**"] },
  ...nextVitals,
  ...nextTs,
  {
    // Règles react-hooks v7 (nouvelles, incluses par eslint-config-next 16) : 30 occurrences dans src/components/atlas,
    // setState dans un effet et refs lues pendant le rendu. Avertissement, le temps de les reprendre un par un.
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
    },
  },
];

export default eslintConfig;
