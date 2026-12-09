import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [{ protocol: 'https', hostname: 'images.unsplash.com' }],
  },
  serverExternalPackages: ['sharp'],
  async redirects() {
    return [
      { source: '/camera/:path*', destination: '/chat', permanent: true },
      { source: '/reels/:path*', destination: '/chat', permanent: true },
      { source: '/stories/:path*', destination: '/chat', permanent: true },
    ]
  },
}

export default nextConfig
