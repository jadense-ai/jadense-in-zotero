/** Report persisted values after commit, including the synchronous legacy adapter. */
export function trySettingsWrite(write: () => void | Promise<void>): boolean | Promise<boolean> {
  try {
    const pending = write()
    return pending ? pending.then(() => true, () => false) : true
  } catch { return false }
}

export function afterSettingsWrite(result: boolean | Promise<boolean>, done: (saved: boolean) => void) {
  if (typeof result === 'boolean') done(result)
  else void result.then(done)
}
