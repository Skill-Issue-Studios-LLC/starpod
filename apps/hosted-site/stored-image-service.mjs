// Vercel's image service for the images stored with the site (see
// stored-images.mjs). One that wasn't stored is used from its own address, as
// it is: the site lets Vercel load no address from elsewhere.
import vercel from '@astrojs/vercel/build-image-service';
import stored from 'virtual:stored-images';

const isRemote = (src) => typeof src === 'string' && /^https?:\/\//i.test(src);
const copyOf = (src) => (Object.hasOwn(stored, src) ? stored[src] : undefined);

export default {
  ...vercel,
  getURL(options, config) {
    if (!isRemote(options.src)) return vercel.getURL(options, config);
    const src = copyOf(options.src);
    return src ? vercel.getURL({ ...options, src }, config) : options.src;
  },
  getSrcSet(options, config) {
    return isRemote(options.src) && !copyOf(options.src) ? [] : vercel.getSrcSet(options, config);
  }
};
