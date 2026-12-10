import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get('query');
    
    if (!query || query.length > 300) {
      return NextResponse.json(
        { error: 'Query parameter is required' },
        { status: 400 }
      );
    }

    const apiKey = process.env.GOOGLE_PLACES_API_KEY;

    if (!apiKey || apiKey === 'your_google_places_api_key') {
      return NextResponse.json(
        {
          error: 'Google Places API key not configured',
          code: 'not_configured',
          message: 'Set GOOGLE_PLACES_API_KEY on the server.'
        },
        { status: 503 }
      );
    }

    // Google Places Text Search API
    const searchUrl = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(query)}&key=${apiKey}`;
    
    const response = await fetch(searchUrl);
    const data = await response.json();

    if (data.status !== 'OK') {
      // ZERO_RESULTS is not an error — just no matches
      if (data.status === 'ZERO_RESULTS') {
        return NextResponse.json({
          status: 'OK',
          results: []
        });
      }

      console.warn('Google Places API error status:', data.status);
      return NextResponse.json(
        { 
          error: `Google Places API error: ${data.status}`,
          message: data.error_message || 'Unknown Google API error'
        },
        { status: 400 }
      );
    }

    // Transform Google Places results to our format
    const results = data.results.map(place => ({
      place_id: place.place_id,
      name: place.name,
      address: place.formatted_address,
      phone: place.formatted_phone_number || '',
      website: place.website || '',
      rating: place.rating || 0,
      business_status: place.business_status,
      opening_hours: place.opening_hours,
      photos: place.photos,
      types: place.types,
      price_level: place.price_level,
      user_ratings_total: place.user_ratings_total
    }));

    return NextResponse.json({
      status: 'OK',
      results: results
    });

  } catch (error) {
    console.warn('=== SERVER-SIDE GOOGLE PLACES API WARNING ===');
    console.warn('Error:', error.message);

    return NextResponse.json(
      { 
        error: 'Failed to fetch Google Places data',
        message: 'Unexpected error contacting Google Places'
      },
      { status: 500 }
    );
  }
}
