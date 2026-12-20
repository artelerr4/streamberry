import { describe, expect, it } from 'vitest';
import {
  avatarImage,
  themeStylesheet,
} from '@aiostreams/ui/utils/artsite';

describe('artsite urls', () => {
  it('points theme and avatar requests at the Streamberry proxy', () => {
    expect(themeStylesheet('apple-tv')).toBe(
      '/api/v1/streamberry/themes/apple-tv.css'
    );
    expect(avatarImage('4')).toBe('/api/v1/streamberry/avatars/4');
  });
});
