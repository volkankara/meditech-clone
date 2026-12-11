// Local browser preview. Closing or refreshing the page discards bearer tokens and drafts.
const values = new Map<string,string>();
export const storage = {
  read: async (key:string) => values.get(key) ?? null,
  save: async (key:string,value:string) => { values.set(key,value); },
  clear: async (key:string) => { values.delete(key); },
};
