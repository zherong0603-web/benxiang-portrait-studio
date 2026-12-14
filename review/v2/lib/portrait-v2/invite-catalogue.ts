import { hiddenPilotStyles } from './invite-pilot';
import { getSixTemplate } from '../six-templates';
import gallery from './portrait-gallery.json';
import { publicPortraitCatalogue } from '../public-catalogue';
import { styleIds, isP3Style, type V2Style } from './contract';
import { availableP3StyleIds } from './invite-p3';

export function classicStyles(): V2Style[] {
  const catalogue = publicPortraitCatalogue();
  return styleIds.flatMap<V2Style>((id) => {
    const item = catalogue.find(style => style.id === id);
    return item?.audience && item.image
      ? [{id, name:item.name, description:item.description, image:item.image, audience:item.audience}] : [];
  });
}

// Only send public display fields to the browser. A missing recipe must not select a fallback.
export async function inviteStyles(bindings: Cloudflare.Env, includeHidden = false): Promise<V2Style[]> {
  const available = new Set(await availableP3StyleIds(bindings));
  const seasonal = gallery.flatMap<V2Style>(sample => {
    const id = sample.path.match(/^\/samples\/portrait-gallery\/([a-z0-9]+)\.jpg$/)?.[1].toUpperCase();
    if (!isP3Style(id) || !available.has(id)) return [];
    return [{ id, image:sample.path, name:sample.title, description:'单张正面照 · 竖版 3:4',
      audience:sample.group === '男' ? 'male' : 'female' }];
  });
  const hidden = new Set(includeHidden || !bindings.DB ? [] : await hiddenPilotStyles(bindings.DB));
  const classic = classicStyles().filter(style => getSixTemplate(style.id)?.photographyPrompt?.trim());
  return [...seasonal, ...classic].filter(style => !hidden.has(style.id));
}
