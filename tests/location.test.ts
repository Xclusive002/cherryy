import { describe, expect, it } from 'vitest'
import { filterCountryChoices, type CountryChoice } from '../src/shared/location'

const choices: CountryChoice[] = [
  {
    id: 'united-states',
    iso2: 'US',
    name: 'United States',
    phoneCode: '+1',
    currency: 'USD',
    defaultDistanceUnit: 'mi',
  },
  {
    id: 'ghana',
    iso2: 'GH',
    name: 'Ghana',
    phoneCode: '+233',
    currency: 'GHS',
    defaultDistanceUnit: 'km',
  },
  {
    id: 'nigeria',
    iso2: 'NG',
    name: 'Nigeria',
    phoneCode: '+234',
    currency: 'NGN',
    defaultDistanceUnit: 'km',
  },
]

describe('location country choices', () => {
  it('shows African countries by default and allows worldwide country search', () => {
    expect(filterCountryChoices(choices, '').map((country) => country.iso2)).toEqual(['NG', 'GH'])
    expect(filterCountryChoices(choices, 'United').map((country) => country.iso2)).toEqual(['US'])
  })
})
