"use client";

import { useState } from "react";
import Image from "next/image";
import { ArrowRight, CheckCircle2, Navigation, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppStore } from "@/lib/store";
import { RiderServiceBadge } from "../rider/rider-service";
import styles from "./rider-landing.module.css";

const features = [
  { icon: Navigation, title: "Review the route", description: "See both stops before accepting. Open directions to your next stop during the job." },
  { icon: CheckCircle2, title: "Confirm the handoff", description: "Verify passenger pickups with a code, or capture a signature and photo for deliveries." },
  { icon: Wallet, title: "Track your earnings", description: "See completed jobs, cash earnings, and payments to Fetch-It." },
];

const steps = [
  { title: "Apply as a rider", description: "Choose your vehicle and services, then upload the required documents. You can save your application and return later." },
  { title: "Get approved", description: "Complete document review, orientation, and assessment for your selected services." },
  { title: "Go online", description: "Share your location and enable notifications to receive nearby offers for your approved services." },
];

export function LandingView() {
  const demoEnabled = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_ENABLE_DEMO_SEED === "true";
  const setView = useAppStore((state) => state.setView);
  const setPendingRole = useAppStore((state) => state.setPendingRole);
  const [startingDemo, setStartingDemo] = useState(false);
  const [demoError, setDemoError] = useState("");

  function openAccount(view: "login" | "signup") {
    setPendingRole("RIDER");
    setView(view);
  }

  async function tryDemo() {
    setStartingDemo(true);
    setDemoError("");
    try {
      const seed = await fetch("/api/auth/seed", { method: "POST" });
      if (!seed.ok) throw new Error();
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "rider@fetchit.app", password: "demo1234", role: "RIDER" }),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setPendingRole("RIDER");
      useAppStore.getState().setUser(data.user);
    } catch {
      setDemoError("Couldn’t open the demo. Try again or sign in with your rider account.");
    } finally {
      setStartingDemo(false);
    }
  }

  return (
    <div id="rider-top" className={styles.page}>
      <header className={`${styles.container} ${styles.header}`}>
        <RiderWordmark />
        <nav className={styles.navigation} aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
        </nav>
        <Button type="button" variant="outline" className={styles.signIn} onClick={() => openAccount("login")}>Sign in</Button>
      </header>
      <main>
      <div className={styles.firstScreen}>
        <section className={`${styles.container} ${styles.hero}`} aria-labelledby="rider-landing-title">
          <div className={styles.copy}>
            <p className={styles.coverage}>For riders in Pangasinan</p>
            <h1 id="rider-landing-title">Fetch<span>-It</span> Rider</h1>
            <p className={styles.tagline}>Drive. Deliver. Get paid.</p>
            <p className={styles.intro}>See pickup, drop-off, and fare before you accept a job.</p>
            <div className={`rd-service-list ${styles.services}`}><RiderServiceBadge type="DELIVERY"/><RiderServiceBadge type="RIDE" plural/></div>
            <Button type="button" className={styles.apply} onClick={() => openAccount("signup")}>
              Apply as a rider <ArrowRight size={18} aria-hidden="true" />
            </Button>
          </div>
          <Image
            className={styles.courier}
            src="/rider-landing-courier.webp"
            alt="Illustration of a motorcycle courier following a route on a phone map"
            width={1200}
            height={1003}
            loading="eager"
            fetchPriority="high"
            unoptimized
          />
        </section>
      </div>

      <div className={styles.container}>
        <section id="features" className={styles.section} aria-labelledby="rider-landing-features">
          <h2 id="rider-landing-features">From pickup to payday</h2>
          <div className={styles.featureGrid}>
            {features.map(({ icon: Icon, title, description }) => (
              <div key={title} className={styles.feature}>
                <span className={styles.featureIcon}><Icon size={22} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="how-it-works" className={`${styles.section} ${styles.stepsSection}`} aria-labelledby="rider-landing-steps">
          <h2 id="rider-landing-steps">How to get started</h2>
          <ol className={styles.steps}>
            {steps.map(({ title, description }, index) => (
              <li key={title}>
                <span className={styles.stepNumber} aria-hidden="true">{index + 1}</span>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ol>
          <div className={styles.bottomActions}>
            <Button type="button" className={styles.apply} onClick={() => openAccount("signup")}>
              Apply as a rider <ArrowRight size={18} aria-hidden="true" />
            </Button>
            {demoEnabled && <Button type="button" variant="outline" className={styles.signIn} onClick={tryDemo} disabled={startingDemo}>
              {startingDemo ? "Opening demo…" : "Try the demo rider account"}
            </Button>}
          </div>
          {demoError && <p role="alert" className={styles.demoError}>{demoError}</p>}
        </section>
      </div>
      </main>

      <footer className={styles.footer}>
        <div className={styles.container}>
          <RiderWordmark />
          <a className={styles.artCredit} href="https://storyset.com/illustration/delivery/amico">Delivery illustration by Storyset</a>
          <p>© {new Date().getFullYear()} Fetch-It</p>
        </div>
      </footer>
    </div>
  );
}

function RiderWordmark() {
  return (
    <a className={styles.wordmark} href="#rider-top" aria-label="Fetch-It Rider home">
      <Image src="/rider-icon-192.png" alt="" width={38} height={38} unoptimized />
      <span>Fetch<span className={styles.brandAccent}>-It</span> <span className={styles.riderLabel}>Rider</span></span>
    </a>
  );
}
