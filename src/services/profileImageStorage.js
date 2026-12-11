import { persistentStorage } from './persistentStorage';

// Profile images are large base64 strings. They are stored under their own key and
// only rewritten when they change, so the main state written on every edit stays
// small. In memory the profile still holds them, so the rest of the app is unaffected.
export const IMAGE_FIELDS = ['profilePicture', 'backgroundImage', 'heroImage'];
export const imagesKey = (name) => `${name}:images`;

/** Put stored images back into a persisted { state, version } object. */
export const mergeImages = (persisted, imagesJson) => {
  if (!persisted?.state?.profile || !imagesJson) return persisted;
  let images;
  try {
    images = JSON.parse(imagesJson);
  } catch {
    return persisted;
  }
  const profile = { ...persisted.state.profile };
  IMAGE_FIELDS.forEach((f) => {
    if (typeof images[f] === 'string' && images[f]) profile[f] = images[f];
  });
  return { ...persisted, state: { ...persisted.state, profile } };
};

const pickImages = (profile) => {
  const images = {};
  IMAGE_FIELDS.forEach((f) => { images[f] = (profile && profile[f]) || ''; });
  return images;
};

/** zustand persist storage that keeps profile images apart from the main state. */
export const createProfileImageStorage = () => {
  const lastImages = new Map(); // name -> images object last handed to storage

  return {
    async getItem(name) {
      const imagesJson = await persistentStorage.getItem(imagesKey(name));
      // Read the main key last: persistentStorage.lastSource then describes it.
      const main = await persistentStorage.getItem(name);
      if (!main) return null;
      // Remember what is actually in the images key. Old saves keep images inline
      // and have no images key yet, so the first save must write them there.
      let stored = null;
      try {
        stored = imagesJson ? pickImages(JSON.parse(imagesJson)) : null;
      } catch {
        stored = null;
      }
      if (stored) lastImages.set(name, stored);
      else lastImages.delete(name);
      return mergeImages(JSON.parse(main), imagesJson);
    },

    setItem(name, value) {
      const profile = value?.state?.profile;
      if (!profile) {
        persistentStorage.setItem(name, JSON.stringify(value));
        return;
      }
      const images = pickImages(profile);
      const previous = lastImages.get(name);
      const changed = !previous || IMAGE_FIELDS.some((f) => previous[f] !== images[f]);
      // Images first: if they could not be queued, keep them inline instead of losing them.
      let imagesQueued = true;
      if (changed) {
        imagesQueued = persistentStorage.setItem(imagesKey(name), JSON.stringify(images));
        if (imagesQueued) lastImages.set(name, images);
      }
      const slimProfile = { ...profile };
      if (imagesQueued) IMAGE_FIELDS.forEach((f) => { slimProfile[f] = ''; });
      persistentStorage.setItem(name, JSON.stringify({ ...value, state: { ...value.state, profile: slimProfile } }));
    },

    async removeItem(name) {
      lastImages.delete(name);
      await persistentStorage.removeItem(name);
      await persistentStorage.removeItem(imagesKey(name));
    }
  };
};
