import Image from 'next/image';
import Link from 'next/link';

export default function HomePage() {
  return (
    <div
      className="relative flex min-h-screen flex-col overflow-x-clip text-white"
      style={{
        backgroundImage: [
          'radial-gradient(ellipse 55% 65% at 18% 95%, rgba(51, 167, 245, 0.28) 0%, rgba(51, 167, 245, 0) 70%)',
          'radial-gradient(ellipse 48% 60% at 72% 85%, rgba(51, 167, 245, 0.22) 0%, rgba(51, 167, 245, 0) 70%)',
          'linear-gradient(90deg, rgb(0, 0, 0) 0%, rgb(18, 18, 18) 100%)',
        ].join(', '),
      }}
    >
      {/* Top Bar — exact Figma 72px bar with centered brand and right auth actions */}
      <header className="sticky top-0 z-20 w-full border-b border-white/[0.08] bg-black/60 backdrop-blur-sm">
        <div className="mx-auto grid h-[72px] w-full max-w-[1440px] grid-cols-2 items-center px-6 sm:grid-cols-3 sm:px-[56px]">
          <div className="hidden sm:block" />
          <Link href="/" className="flex items-center gap-[9px] sm:justify-self-center">
            <Image src="/assets/cover/logo.svg" alt="Paysplit" width={30} height={30} priority />
            <span className="text-[16px] font-medium leading-none tracking-tight text-white">Paysplit</span>
          </Link>
          <nav className="flex items-center justify-end gap-3 text-xs sm:text-sm">
            <Link href="/login" className="font-medium text-[#b3b3b3] transition-colors hover:text-white">
              Sign in
            </Link>
            <Link
              href="/register"
              className="rounded-full bg-[#33a7f5] px-4 py-1.5 font-medium text-white transition-colors hover:bg-[#1d93e2]"
            >
              Get started
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero Stage — 1440x801 Figma Cover composition */}
      <main className="relative mx-auto flex w-full max-w-[1440px] flex-1 flex-col justify-center overflow-hidden px-6 pb-16 pt-10 sm:px-[56px] lg:block lg:min-h-[801px] lg:p-0">
        {/* Desktop MacBook Mockup Layer */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-[80px] top-[-155px] hidden h-[1197.75px] w-[1597px] origin-top-left lg:block lg:scale-[0.86] xl:scale-100"
        >
          <Image
            src="/assets/cover/macbook.png"
            alt=""
            width={1010}
            height={613}
            priority
            className="absolute left-[190.31px] top-[324.19px] h-[612.98px] w-[1009.30px] max-w-none object-cover"
          />
          <Image
            src="/assets/cover/screen.png"
            alt=""
            width={651}
            height={560}
            priority
            className="absolute left-[534.19px] top-[335.9px] h-[560.28px] w-[651.04px] max-w-none object-cover"
          />
          <Image
            src="/assets/cover/platform.png"
            alt=""
            width={1597}
            height={372}
            priority
            className="absolute left-0 top-[825.38px] h-[372.37px] w-[1597px] max-w-none object-cover"
          />
        </div>

        {/* Subtle Dark Radial Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[-416px] left-[calc(50%+260px)] top-[497px] hidden w-[720px] -translate-x-1/2 rounded-full bg-[#121212cc] blur-[97px] lg:block"
        />

        {/* Hero Copy & Store Buttons — Figma left-[56px] top-[170px] */}
        <div className="relative z-10 flex max-w-[493px] flex-col gap-[33px] lg:absolute lg:left-[56px] lg:top-[170px]">
          <h1 className="text-[40px] font-normal leading-[1.06] tracking-[-0.02em] text-white sm:text-[56px] lg:text-[70px] lg:leading-[61px]">
            We automate salary partitions that ignite financial clarity.
          </h1>

          <div className="flex flex-wrap items-center gap-[8px]">
            <Link
              href="/register"
              className="flex h-[58.5px] w-[178px] items-center justify-center gap-[8px] rounded-[20px] border border-white/[0.08] bg-[#121212] px-4 transition-colors hover:border-white/20 hover:bg-[#1a1a1a]"
            >
              <Image src="/assets/cover/apple.svg" alt="" width={28} height={28} />
              <span className="flex flex-col text-left">
                <span className="text-[11px] leading-[1.3] text-[#b3b3b3]">Download on the</span>
                <span className="text-[16px] font-medium leading-[1.35] text-white">App Store</span>
              </span>
            </Link>

            <Link
              href="/register"
              className="flex h-[58.5px] w-[173px] items-center justify-center gap-[8px] rounded-[20px] border border-white/[0.08] bg-[#121212] px-4 transition-colors hover:border-white/20 hover:bg-[#1a1a1a]"
            >
              <Image src="/assets/cover/play.svg" alt="" width={24} height={24} />
              <span className="flex flex-col text-left">
                <span className="text-[11px] leading-[1.3] text-[#b3b3b3]">Download on the</span>
                <span className="text-[16px] font-medium leading-[1.35] text-white">Google play</span>
              </span>
            </Link>
          </div>
        </div>

        {/* Mobile / Tablet Mockup Preview */}
        <div className="relative z-10 mt-10 w-full lg:hidden">
          <Image
            src="/assets/cover/screen.png"
            alt="PaySplit dashboard preview"
            width={651}
            height={560}
            className="mx-auto h-auto w-full max-w-md rounded-xl border border-white/10 shadow-modal"
          />
        </div>
      </main>
    </div>
  );
}
