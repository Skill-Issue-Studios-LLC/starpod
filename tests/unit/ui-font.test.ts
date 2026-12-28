import { describe, expect, test } from 'vitest';

import { centerUiFont } from 'starpod/src/lib/ui-font';

describe('centerUiFont', () => {
  test('adds the metrics to a web font face and leaves the rest', () => {
    const html =
      '<style>@font-face{font-family:"F";font-style:normal;}:root{--f:"F";}</style><link rel="preload">';
    expect(centerUiFont(html)).toBe(
      '<style>@font-face{font-family:"F";font-style:normal;ascent-override:94.5%;descent-override:30.5%;}:root{--f:"F";}</style><link rel="preload">'
    );
  });

  test("replaces a fallback's metrics, allowing for its size-adjust", () => {
    const face = centerUiFont(`@font-face {
  size-adjust: 125%;
  ascent-override: 84.8816%;
  descent-override: 18.6325%;
  line-gap-override: 0%;
}`);
    expect(face.match(/ascent-override/g)).toHaveLength(1);
    expect(face).toContain('ascent-override:75.6%');
    expect(face).toContain('descent-override:24.4%');
    expect(face).toContain('line-gap-override: 0%');
  });
});
