type Updates = { provider?: string; repository?: string }

// Only a GitHub owner/repo may be compiled into an APK. No URL or implicit upstream.
export function resolveUpdateRepository(settings: Updates, env: Record<string, string | undefined>) {
  const provider = (env.PICKDAY_UPDATE_PROVIDER ?? settings.provider ?? 'offline').trim()
  if (!provider || provider === 'offline') return ''
  if (provider !== 'github') throw new Error('PICKDAY_UPDATE_PROVIDER must be offline or github')

  const repository = (env.PICKDAY_UPDATE_REPOSITORY ?? settings.repository ?? '').trim()
  const [owner, repo, ...extra] = repository.split('/')
  if (
    extra.length || !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(owner) ||
    !repo || !/^[a-zA-Z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..'
  ) {
    throw new Error('Set PICKDAY_UPDATE_REPOSITORY to the GitHub owner/repo for this build')
  }
  return repository
}
