import airportDefinitions from '#content/airports';

export const airports = new Map(
  airportDefinitions.map((airport) => [airport.code, airport]),
);

if (airports.size !== airportDefinitions.length)
  throw new Error('Airport codes must be unique');
