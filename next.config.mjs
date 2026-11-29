/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  // Базовые защитные заголовки. Конструктор открывается во фрейме на этом же сайте, поэтому SAMEORIGIN.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
  images: {
    unoptimized: true,
  },
  // Файлы данных читаются на сервере через fs — говорим Next включить их в серверную сборку (важно для Vercel).
  outputFileTracingIncludes: {
    '/api/builds': ['./data/builds.json'],
    '/api/reviews': ['./data/reviews.json'],
    '/api/img/[name]': ['./data/uploads/**/*'],
  },
}

export default nextConfig
