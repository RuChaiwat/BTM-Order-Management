import { type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'

export async function middleware(request: NextRequest) {
  return updateSession(request)
}

export const config = {
  // manifest.webmanifest added alongside favicon.ico -- same reasoning: a static, public file a
  // browser fetches on its own (deciding whether to offer "Add to Home screen"/install) before, or
  // without, any login session, so it must resolve as itself instead of redirecting to /login.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
