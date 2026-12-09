import { JSDOM } from 'jsdom';
import { skeletonOf, type Skeleton } from './skeleton.ts';

export function skeletonOfHtml(html: string): Skeleton {
  return skeletonOf(new JSDOM(html).window.document.documentElement);
}
