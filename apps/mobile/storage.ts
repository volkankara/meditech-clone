import * as SecureStore from 'expo-secure-store';

export const storage = {
  read: (key: string) => SecureStore.getItemAsync(key),
  save: (key: string, value: string) => SecureStore.setItemAsync(key, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  }),
  clear: (key: string) => SecureStore.deleteItemAsync(key),
};
