import { create } from 'zustand';

/** A view switch never changes who owns the live microphone or meeting. */
export const useWrittenViewStore = create<{ visible: boolean; setVisible(visible: boolean): void }>((set) => ({
  visible: false,
  setVisible: (visible) => set({ visible }),
}));
