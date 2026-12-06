/** compose: project + analysis + theme → scene (spec §6.8). */
export { ComposeError, type ComposeInput, compose } from "./compose.js";
export { type ComposedProject, type ComposeProjectOptions, composeProject } from "./project.js";
export {
  type Pass,
  SCENE_VERSION,
  type Scene,
  type SceneCamera,
  type SceneIssue,
  type SceneLayer,
  type SceneMusic,
  type SceneSound,
} from "./scene.js";
export {
  applyWordFixes,
  buildCaptions,
  type CaptionLine,
  type CaptionOptions,
  type SceneWord,
} from "./words.js";
