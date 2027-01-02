import { getCollection } from 'astro:content';

export const getGuides = async () => (await getCollection('guides')).sort((a, b) => a.data.order - b.data.order);
