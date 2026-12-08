import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { CityChoice } from '../shared/location'
import { dealbreakerTags, vibeTags } from '../shared/onboarding'
import { useAuth } from './AuthProvider'
import LocationPicker from './LocationPicker'
import { Button, Sheet, Toast } from './design/primitives'
import './settings.css'

type SettingsTab = 'profile' | 'preferences' | 'account'
type Visibility = 'everyone' | 'liked_only' | 'hidden'
type Intent = 'tonight' | 'this_week' | 'flexible' | 'ongoing_casual'

interface ProfileSettings {
  displayName: string
  gender: string
  bio: string | null
  distanceUnit: 'km' | 'mi'
  cityId: string
  countryCode: string
  city: SettingsCity | null
}

type SettingsCity = CityChoice & {
  defaultDistanceUnit?: 'km' | 'mi'
  expiresAt?: number
}

interface PreferencesSettings {
  seekingGenders: string[]
  ageMin: number
  ageMax: number
  maxDistanceKm: number
  sameCountryOnly: boolean
  intent: Intent
  intentNote: string | null
  availabilityMask: number
  vibeTags: string[]
  dealbreakers: string[]
  visibility: Visibility
}

interface AccountSettings {
  pauseChatAllowed: boolean
  notifyNewMatches: boolean
  notifyNewMessages: boolean
  status: string
  paused: boolean
}

interface BlockedUser {
  userId: string
  displayName: string | null
  cityName: string | null
  countryName: string | null
}

interface SettingsResponse {
  profile: (ProfileSettings & { age: number; countryNotice: string | null }) | null
  preferences: PreferencesSettings | null
  account: AccountSettings
  travel: (SettingsCity & { expiresAt: number }) | null
  blockedUsers: BlockedUser[]
}

interface ProfileForm {
  displayName: string
  gender: string
  genderDescription: string
  bio: string
  distanceUnit: 'km' | 'mi'
  city: SettingsCity | null
}

interface PreferencesForm {
  seekingGenders: string[]
  ageMin: number
  ageMax: number
  maxDistance: number | 'same_country' | 'anywhere'
  intent: Intent
  intentNote: string
  availabilityMask: number
  vibeTags: string[]
  dealbreakers: string[]
  visibility: Visibility
}

const emptyPreferences: PreferencesForm = {
  seekingGenders: [],
  ageMin: 18,
  ageMax: 99,
  maxDistance: 50,
  intent: 'flexible',
  intentNote: '',
  availabilityMask: 0,
  vibeTags: [],
  dealbreakers: [],
  visibility: 'everyone',
}

const intentOptions: ReadonlyArray<readonly [Intent, string]> = [
  ['tonight', 'Tonight'],
  ['this_week', 'This week'],
  ['flexible', 'Flexible'],
  ['ongoing_casual', 'Ongoing casual'],
]

function isIntent(value: string): value is Intent {
  return intentOptions.some(([intent]) => intent === value)
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (!response.ok)
    throw new Error(body && 'error' in body ? body.error : 'The request could not be completed.')
  return body as T
}

function defaultProfile(): ProfileForm {
  return {
    displayName: '',
    gender: 'woman',
    genderDescription: '',
    bio: '',
    distanceUnit: 'km',
    city: null,
  }
}

function maxDistanceValue(preferences: PreferencesSettings): PreferencesForm['maxDistance'] {
  if (preferences.sameCountryOnly) return 'same_country'
  if (preferences.maxDistanceKm >= 20000) return 'anywhere'
  return preferences.maxDistanceKm
}

export default function SettingsPage() {
  const { isLoading, user, profileComplete, signOut } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<SettingsTab>('profile')
  const [profile, setProfile] = useState<ProfileForm>(defaultProfile)
  const [preferences, setPreferences] = useState<PreferencesForm>(emptyPreferences)
  const [account, setAccount] = useState<AccountSettings>({
    pauseChatAllowed: true,
    notifyNewMatches: true,
    notifyNewMessages: true,
    status: 'active',
    paused: false,
  })
  const [travelCity, setTravelCity] = useState<SettingsCity | null>(null)
  const [travelExpiry, setTravelExpiry] = useState(() =>
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  )
  const [travelMinDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10))
  const [travelMaxDate] = useState(() =>
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  )
  const [showTravelPicker, setShowTravelPicker] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => requestJson<SettingsResponse>('/api/settings'),
    enabled: Boolean(user && profileComplete),
  })

  // Hydrate this form from the TanStack Query result.
  useEffect(() => {
    if (!settings.data) return
    const data = settings.data
    if (data.profile) {
      const [gender, ...description] = data.profile.gender.split(':')
      // This copies the loaded server snapshot into the editable form.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setProfile({
        displayName: data.profile.displayName,
        gender: gender === 'self_describe' ? 'self_describe' : gender,
        genderDescription: description.join(':'),
        bio: data.profile.bio ?? '',
        distanceUnit: data.profile.distanceUnit,
        city: data.profile.city,
      })
    }
    if (data.preferences) {
      setPreferences({
        ...data.preferences,
        maxDistance: maxDistanceValue(data.preferences),
        intentNote: data.preferences.intentNote ?? '',
      })
    }
    setAccount(data.account)
    if (data.travel) {
      setTravelCity(data.travel)
      setTravelExpiry(new Date(data.travel.expiresAt * 1000).toISOString().slice(0, 10))
    }
  }, [settings.data])

  if (isLoading) return <p className="auth-loading">Checking your sign-in…</p>
  if (!user) return <Navigate to="/" replace />
  if (!profileComplete) return <Navigate to="/onboarding" replace />

  function showError(reason: unknown) {
    setError(reason instanceof Error ? reason.message : 'The change could not be saved.')
  }

  async function saveProfile() {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      if (!profile.city) throw new Error('Choose a city before saving your profile.')
      await requestJson('/api/settings/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: profile.displayName,
          gender: profile.gender,
          genderDescription:
            profile.gender === 'self_describe' ? profile.genderDescription : undefined,
          bio: profile.bio,
          cityId: profile.city.id,
          distanceUnit: profile.distanceUnit,
          seekingGenders: preferences.seekingGenders,
          ageMin: preferences.ageMin,
          ageMax: preferences.ageMax,
          maxDistance: preferences.maxDistance,
          intent: preferences.intent,
          intentNote: preferences.intentNote,
          availabilityMask: preferences.availabilityMask,
          vibeTags: preferences.vibeTags,
          dealbreakers: preferences.dealbreakers,
          visibility: preferences.visibility,
        }),
      })
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      await queryClient.invalidateQueries({ queryKey: ['feed'] })
      setNotice('Profile saved. Your discovery settings are up to date.')
    } catch (reason) {
      showError(reason)
    } finally {
      setSaving(false)
    }
  }

  async function saveAccount(next: AccountSettings) {
    setSaving(true)
    setError('')
    try {
      await requestJson('/api/settings/account', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pauseChatAllowed: next.pauseChatAllowed,
          notifyNewMatches: next.notifyNewMatches,
          notifyNewMessages: next.notifyNewMessages,
        }),
      })
      setAccount(next)
      setNotice('Account settings saved.')
    } catch (reason) {
      showError(reason)
    } finally {
      setSaving(false)
    }
  }

  async function togglePause(paused: boolean) {
    const next = { ...account, paused }
    setSaving(true)
    setError('')
    try {
      await requestJson('/api/settings/pause', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused, allowChat: next.pauseChatAllowed }),
      })
      setAccount(next)
      await queryClient.invalidateQueries({ queryKey: ['feed'] })
      setNotice(paused ? 'You are hidden from discovery.' : 'You are visible in discovery again.')
    } catch (reason) {
      showError(reason)
    } finally {
      setSaving(false)
    }
  }

  async function saveTravel() {
    if (!travelCity) return
    const expiresAt = Math.floor(new Date(`${travelExpiry}T23:59:59`).getTime() / 1000)
    setSaving(true)
    setError('')
    try {
      await requestJson('/api/settings/travel-location', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityId: travelCity.id, expiresAt }),
      })
      setShowTravelPicker(false)
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      await queryClient.invalidateQueries({ queryKey: ['feed'] })
      setNotice(`Travel mode is set through ${new Date(expiresAt * 1000).toLocaleDateString()}.`)
    } catch (reason) {
      showError(reason)
    } finally {
      setSaving(false)
    }
  }

  async function clearTravel() {
    setSaving(true)
    setError('')
    try {
      await requestJson('/api/settings/travel-location', { method: 'DELETE' })
      setTravelCity(null)
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      await queryClient.invalidateQueries({ queryKey: ['feed'] })
      setNotice('Travel mode is off.')
    } catch (reason) {
      showError(reason)
    } finally {
      setSaving(false)
    }
  }

  async function unblock(userId: string) {
    try {
      await requestJson(`/api/settings/blocked-users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
      })
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      setNotice('Person unblocked.')
    } catch (reason) {
      showError(reason)
    }
  }

  async function logoutEverywhere() {
    try {
      await requestJson('/api/settings/logout-all', { method: 'POST' })
      await signOut()
      navigate('/', { replace: true })
    } catch (reason) {
      showError(reason)
    }
  }

  async function requestExport() {
    setError('')
    try {
      await requestJson('/api/settings/export', { method: 'POST' })
      setNotice(
        'Your export is being prepared. We will email a private download link that expires after seven days.',
      )
    } catch (reason) {
      showError(reason)
    }
  }

  async function deleteAccount() {
    setError('')
    if (deleteConfirmation !== 'DELETE') {
      setError('Type DELETE exactly to confirm account removal.')
      return
    }
    try {
      await requestJson('/api/settings/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation: deleteConfirmation }),
      })
      await signOut()
      navigate('/', { replace: true })
    } catch (reason) {
      showError(reason)
    }
  }

  function updatePreference<K extends keyof PreferencesForm>(key: K, value: PreferencesForm[K]) {
    setPreferences((current) => ({ ...current, [key]: value }))
  }

  function toggleListValue(key: 'seekingGenders' | 'vibeTags' | 'dealbreakers', value: string) {
    setPreferences((current) => ({
      ...current,
      [key]: current[key].includes(value)
        ? current[key].filter((item) => item !== value)
        : [...current[key], value],
    }))
  }

  const tabs: ReadonlyArray<readonly [SettingsTab, string]> = [
    ['profile', 'Edit profile'],
    ['preferences', 'Preferences'],
    ['account', 'Privacy & account'],
  ]

  if (settings.isLoading) return <p className="auth-loading">Loading your settings…</p>
  if (settings.isError) {
    return (
      <main className="settings-shell">
        <Toast tone="error">{settings.error.message}</Toast>
        <Button onClick={() => void settings.refetch()}>Try again</Button>
      </main>
    )
  }

  return (
    <main className="settings-shell">
      <header className="settings-header">
        <Link className="cherry-wordmark" to="/app">
          Cherryy
        </Link>
        <nav aria-label="Main navigation">
          <Link to="/app">Discover</Link>
          <Link to="/matches">Matches</Link>
          <Link aria-current="page" to="/settings">
            Settings
          </Link>
        </nav>
      </header>
      <section className="settings-intro">
        <p className="cherry-kicker">Your choices, your pace</p>
        <h1>Settings that fit you.</h1>
      </section>
      {notice && <Toast>{notice}</Toast>}
      {error && <Toast tone="error">{error}</Toast>}
      <div className="settings-layout">
        <nav className="settings-tabs" aria-label="Settings sections">
          {tabs.map(([value, label]) => (
            <button
              type="button"
              key={value}
              aria-current={tab === value ? 'page' : undefined}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </nav>
        <section className="settings-folio">
          {tab === 'profile' && (
            <div className="settings-section">
              <h2>Edit profile</h2>
              <p>Your age is shown to others. Your date of birth stays private.</p>
              <label htmlFor="settings-name">Display name</label>
              <input
                id="settings-name"
                maxLength={80}
                value={profile.displayName}
                onChange={(event) => setProfile({ ...profile, displayName: event.target.value })}
              />
              <label htmlFor="settings-gender">Gender</label>
              <select
                id="settings-gender"
                value={profile.gender}
                onChange={(event) => setProfile({ ...profile, gender: event.target.value })}
              >
                <option value="man">Man</option>
                <option value="woman">Woman</option>
                <option value="non_binary">Non-binary</option>
                <option value="self_describe">Self-describe</option>
              </select>
              {profile.gender === 'self_describe' && (
                <>
                  <label htmlFor="settings-gender-description">Describe your gender</label>
                  <input
                    id="settings-gender-description"
                    maxLength={40}
                    value={profile.genderDescription}
                    onChange={(event) =>
                      setProfile({ ...profile, genderDescription: event.target.value })
                    }
                  />
                </>
              )}
              <label htmlFor="settings-bio">A little about you</label>
              <textarea
                id="settings-bio"
                maxLength={300}
                rows={4}
                value={profile.bio}
                onChange={(event) => setProfile({ ...profile, bio: event.target.value })}
              />
              <label htmlFor="settings-distance-unit">Distance unit</label>
              <select
                id="settings-distance-unit"
                value={profile.distanceUnit}
                onChange={(event) =>
                  setProfile({
                    ...profile,
                    distanceUnit: event.target.value === 'mi' ? 'mi' : 'km',
                  })
                }
              >
                <option value="km">Kilometres</option>
                <option value="mi">Miles</option>
              </select>
              <div className="settings-location">
                <div>
                  <h3>Your city</h3>
                  <p>
                    {profile.city
                      ? [profile.city.name, profile.city.stateName, profile.city.countryName]
                          .filter(Boolean)
                          .join(', ')
                      : 'Choose a city'}
                  </p>
                </div>
                <LocationPicker
                  initialCity={profile.city}
                  showTravelMode={false}
                  onSelect={(city) => {
                    setProfile({
                      ...profile,
                      city,
                      distanceUnit: city.defaultDistanceUnit ?? profile.distanceUnit,
                    })
                  }}
                />
              </div>
              <Button disabled={saving} onClick={() => void saveProfile()}>
                {saving ? 'Saving…' : 'Save profile'}
              </Button>
            </div>
          )}
          {tab === 'preferences' && (
            <div className="settings-section">
              <h2>Who you want to meet</h2>
              <fieldset>
                <legend>Gender</legend>
                {[
                  ['men', 'Men'],
                  ['women', 'Women'],
                  ['non_binary', 'Non-binary people'],
                  ['everyone', 'Everyone'],
                ].map(([value, label]) => (
                  <label className="settings-check" key={value}>
                    <input
                      type="checkbox"
                      checked={preferences.seekingGenders.includes(value)}
                      onChange={() => toggleListValue('seekingGenders', value)}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
              <div className="settings-inline-fields">
                <div>
                  <label htmlFor="settings-age-min">Minimum age</label>
                  <input
                    id="settings-age-min"
                    type="number"
                    min={18}
                    max={99}
                    value={preferences.ageMin}
                    onChange={(event) => updatePreference('ageMin', Number(event.target.value))}
                  />
                </div>
                <div>
                  <label htmlFor="settings-age-max">Maximum age</label>
                  <input
                    id="settings-age-max"
                    type="number"
                    min={18}
                    max={99}
                    value={preferences.ageMax}
                    onChange={(event) => updatePreference('ageMax', Number(event.target.value))}
                  />
                </div>
              </div>
              <label htmlFor="settings-radius">Maximum distance</label>
              <select
                id="settings-radius"
                value={String(preferences.maxDistance)}
                onChange={(event) => {
                  const value = event.target.value
                  updatePreference(
                    'maxDistance',
                    value === 'anywhere' || value === 'same_country' ? value : Number(value),
                  )
                }}
              >
                <option value="10">10 km</option>
                <option value="25">25 km</option>
                <option value="50">50 km</option>
                <option value="100">100 km</option>
                <option value="250">250 km</option>
                <option value="500">500 km</option>
                <option value="same_country">Same country only</option>
                <option value="anywhere">Anywhere</option>
              </select>
              <label htmlFor="settings-intent">What you are after</label>
              <select
                id="settings-intent"
                value={preferences.intent}
                onChange={(event) => {
                  if (isIntent(event.target.value)) updatePreference('intent', event.target.value)
                }}
              >
                {intentOptions.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <label htmlFor="settings-intent-note">A short note (optional)</label>
              <input
                id="settings-intent-note"
                maxLength={120}
                value={preferences.intentNote}
                onChange={(event) => updatePreference('intentNote', event.target.value)}
              />
              <fieldset>
                <legend>Vibes</legend>
                <div className="settings-chip-list">
                  {vibeTags.map((tag) => (
                    <label className="settings-chip" key={tag}>
                      <input
                        type="checkbox"
                        checked={preferences.vibeTags.includes(tag)}
                        onChange={() => toggleListValue('vibeTags', tag)}
                      />
                      {tag}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>Boundaries</legend>
                <div className="settings-chip-list">
                  {dealbreakerTags.map((tag) => (
                    <label className="settings-chip" key={tag}>
                      <input
                        type="checkbox"
                        checked={preferences.dealbreakers.includes(tag)}
                        onChange={() => toggleListValue('dealbreakers', tag)}
                      />
                      {tag}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>Who can see your profile</legend>
                {[
                  ['everyone', 'Everyone who fits your preferences'],
                  ['liked_only', 'People you have liked'],
                  ['hidden', 'No one (Plus incognito)'],
                ].map(([value, label]) => (
                  <label className="settings-radio" key={value}>
                    <input
                      type="radio"
                      name="visibility"
                      checked={preferences.visibility === value}
                      onChange={() => updatePreference('visibility', value as Visibility)}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
              <Button disabled={saving} onClick={() => void saveProfile()}>
                {saving ? 'Saving…' : 'Save preferences'}
              </Button>
            </div>
          )}
          {tab === 'account' && (
            <div className="settings-section">
              <h2>Privacy & account</h2>
              <aside className="settings-privacy-note">
                <h3>Your location stays coarse</h3>
                <p>
                  Cherryy stores your selected city and coordinates rounded to about a kilometre. We
                  do not save precise browser location. Other people see your city and a distance
                  band, never your coordinates.
                </p>
                <Link to="/legal/privacy">Read the privacy page</Link>
              </aside>
              <section className="settings-group">
                <h3>Travel mode</h3>
                {travelCity ? (
                  <p>
                    {travelCity.name}, {travelCity.countryName}. Ends{' '}
                    {new Date(`${travelExpiry}T00:00:00`).toLocaleDateString()}.
                  </p>
                ) : (
                  <p>Off. Your home city is used for discovery.</p>
                )}
                <Button variant="quiet" onClick={() => setShowTravelPicker((value) => !value)}>
                  {showTravelPicker
                    ? 'Close location picker'
                    : travelCity
                      ? 'Change travel location'
                      : 'Set travel location'}
                </Button>
                {travelCity && (
                  <Button variant="quiet" onClick={() => void clearTravel()}>
                    Turn off travel mode
                  </Button>
                )}
                {showTravelPicker && (
                  <div className="settings-travel-picker">
                    <LocationPicker
                      showTravelMode={false}
                      initialCity={travelCity}
                      onSelect={(city) => setTravelCity(city)}
                    />
                    {travelCity && (
                      <>
                        <label htmlFor="travel-end-date">Travel mode ends</label>
                        <input
                          id="travel-end-date"
                          type="date"
                          min={travelMinDate}
                          max={travelMaxDate}
                          value={travelExpiry}
                          onChange={(event) => setTravelExpiry(event.target.value)}
                        />
                        <Button disabled={saving} onClick={() => void saveTravel()}>
                          Save travel location
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </section>
              <section className="settings-group">
                <h3>Pause discovery</h3>
                <p>
                  Pausing hides you from new discovery. Your existing matches stay in your list.
                </p>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={account.paused}
                    disabled={saving}
                    onChange={(event) => void togglePause(event.target.checked)}
                  />
                  Pause my profile
                </label>
                {account.paused && (
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={account.pauseChatAllowed}
                      disabled={saving}
                      onChange={(event) =>
                        void saveAccount({ ...account, pauseChatAllowed: event.target.checked })
                      }
                    />
                    Keep chatting with my matches while paused
                  </label>
                )}
              </section>
              <section className="settings-group">
                <h3>Email notifications</h3>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={account.notifyNewMatches}
                    onChange={(event) =>
                      void saveAccount({ ...account, notifyNewMatches: event.target.checked })
                    }
                  />
                  Email me about new matches
                </label>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={account.notifyNewMessages}
                    onChange={(event) =>
                      void saveAccount({ ...account, notifyNewMessages: event.target.checked })
                    }
                  />
                  Email me about unread messages
                </label>
              </section>
              <section className="settings-group">
                <h3>Blocked people</h3>
                {settings.data?.blockedUsers.length ? (
                  settings.data.blockedUsers.map((blocked) => (
                    <div className="settings-blocked-person" key={blocked.userId}>
                      <p>
                        {blocked.displayName || 'Cherryy member'}
                        {blocked.cityName ? ` · ${blocked.cityName}` : ''}
                        {blocked.countryName ? `, ${blocked.countryName}` : ''}
                      </p>
                      <Button variant="quiet" onClick={() => void unblock(blocked.userId)}>
                        Unblock
                      </Button>
                    </div>
                  ))
                ) : (
                  <p>You have not blocked anyone.</p>
                )}
              </section>
              <section className="settings-group">
                <h3>Your data and sessions</h3>
                <p>
                  Get a ZIP of your account data and photos. The private download link expires after
                  seven days.
                </p>
                <Button variant="quiet" onClick={() => void requestExport()}>
                  Export my data
                </Button>
                <Button variant="quiet" onClick={() => void logoutEverywhere()}>
                  Log out of all devices
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => void signOut().then(() => navigate('/', { replace: true }))}
                >
                  Log out
                </Button>
              </section>
              <section className="settings-delete">
                <h3>Delete account</h3>
                <p>
                  This hides your profile now and permanently removes your account data and photos.
                </p>
                {!deleteOpen ? (
                  <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
                    Delete my account
                  </Button>
                ) : (
                  <Sheet heading="Confirm account deletion">
                    <p>Deletion is queued and cannot be undone. Type DELETE to confirm.</p>
                    <label htmlFor="delete-confirmation">Type DELETE</label>
                    <input
                      id="delete-confirmation"
                      autoComplete="off"
                      value={deleteConfirmation}
                      onChange={(event) => setDeleteConfirmation(event.target.value)}
                    />
                    <Button variant="destructive" onClick={() => void deleteAccount()}>
                      Confirm delete account
                    </Button>
                    <Button variant="quiet" onClick={() => setDeleteOpen(false)}>
                      Keep my account
                    </Button>
                  </Sheet>
                )}
              </section>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
