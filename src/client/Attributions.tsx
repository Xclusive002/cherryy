import { Link } from 'react-router-dom'

export default function Attributions() {
  return (
    <main className="legal-page">
      <Link to="/" className="location-back-link">
        Back to location picker
      </Link>
      <p className="eyebrow">Credits and licenses</p>
      <h1>Location data</h1>
      <p>
        Country, state and city names, coordinates, phone codes and time zones are seeded from the
        countries-states-cities-database project by dr5hn.
      </p>
      <p>
        Dataset source:{' '}
        <a href="https://github.com/dr5hn/countries-states-cities-database">
          countries-states-cities-database
        </a>
        . The dataset is made available under the Open Database License (ODbL). Cherryy’s use of the
        data does not imply endorsement by the contributors.
      </p>
      <p>
        Dataset records are transformed into Cherryy’s location tables. See the project repository
        for the complete ODbL terms and attribution requirements.
      </p>
    </main>
  )
}
