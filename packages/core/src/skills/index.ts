/** Skills and themes (spec §7). */
export {
  ASSETS_DIR,
  INSTRUCTIONS_FILE,
  type Inspection,
  inspectSkill,
  isSafeSkillPath,
  loadSkill,
  MANIFEST_FILE,
  RECIPE_FILE,
  type Skill,
  SkillError,
  type SkillIssue,
  TEMPLATES_DIR,
  THEMES_DIR,
} from "./load.js";
export { acceptsInput, type Readiness, skillReadiness } from "./readiness.js";
export {
  bundledSkillsDir,
  defaultSkillRoots,
  discoverSkills,
  type InstalledSkill,
  SkillNotFoundError,
  type SkillProblem,
  SkillRegistry,
  type SkillRoot,
  type SkillSource,
  userSkillsDir,
} from "./registry.js";
export { compareVersions, parseVersion, satisfies, type Version } from "./semver.js";
export {
  deepMerge,
  type ResolvedTheme,
  resolveAsset,
  resolveLook,
  resolveTheme,
  setDotted,
  ThemeError,
} from "./themes.js";
