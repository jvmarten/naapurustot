/** What another tab's localStorage write looks like to this one. */
export const storageEvent = (init: { key: string; newValue: string | null }): Event =>
  Object.assign(new Event('storage'), init);
