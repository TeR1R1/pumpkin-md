type SlashCommandsModule = typeof import('./slashCommands');

let slashCommandsPromise: Promise<SlashCommandsModule> | null = null;
let cachedSlashCommands: SlashCommandsModule | null = null;

/**
 * Lazily loads `slashCommands` on demand when the user opens the `/` slash command menu,
 * caching the resolved module for synchronous subsequent access.
 */
export function loadSlashCommands(): Promise<SlashCommandsModule> {
  if (cachedSlashCommands) {
    return Promise.resolve(cachedSlashCommands);
  }
  if (!slashCommandsPromise) {
    slashCommandsPromise = import('./slashCommands')
      .then((mod) => {
        cachedSlashCommands = mod;
        return mod;
      })
      .catch((err) => {
        slashCommandsPromise = null;
        throw err;
      });
  }
  return slashCommandsPromise;
}

export function getCachedSlashCommands(): SlashCommandsModule | null {
  return cachedSlashCommands;
}
