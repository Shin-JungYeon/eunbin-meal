import {defineTheme} from '@astryxdesign/core/theme';
import {butterTheme} from '@astryxdesign/theme-butter';

/**
 * Butter, with the light-mode page background pulled one step darker
 * so cards (`--color-background-card`) read as a distinct surface
 * instead of blending into the page, matching dark mode's contrast.
 * Light-mode cards also get a warm butter-cream tint (dark mode's
 * card color is unchanged) since plain white still read as blending
 * into the cream page background.
 */
export const butterContrastTheme = defineTheme({
  name: 'butter-contrast',
  extends: butterTheme,
  tokens: {
    '--color-background-body': ['#f3f2e2', '#261a13'],
    '--color-background-card': ['#f7e8c8', '#3a2a1f'],
  },
});
