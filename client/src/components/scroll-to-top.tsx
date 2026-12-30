import { useEffect, useState } from "react";
import { AnimatePresence, motion, useScroll } from "framer-motion";
import { ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";

export function ScrollToTop() {
  const { t } = useTranslation();
  const [location] = useLocation();
  const { scrollY } = useScroll();
  const [visible, setVisible] = useState(false);

  const hideOnRoute =
    location.startsWith("/messages") ||
    location.startsWith("/join-video") ||
    location.startsWith("/book") ||
    location.startsWith("/appointments/") ||
    location.startsWith("/profile");

  const hideOnMobileDockRoute =
    location === "/dashboard" ||
    location.startsWith("/patient/dashboard") ||
    location.startsWith("/provider/dashboard") ||
    location.startsWith("/provider/");

  useEffect(() => {
    const unsubscribe = scrollY.on("change", (y) => {
      setVisible(y > 600);
    });
    return () => unsubscribe();
  }, [scrollY]);

  const handleClick = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (hideOnRoute) return null;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, scale: 0.6, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.6, y: 20 }}
          transition={{ type: "spring", stiffness: 260, damping: 22 }}
          className={`fixed bottom-[max(1rem,env(safe-area-inset-bottom))] end-4 md:bottom-24 md:start-6 md:end-auto z-40 ${hideOnMobileDockRoute ? "hidden md:block" : ""}`}
        >
          <Button
            size="icon"
            variant="secondary"
            onClick={handleClick}
            data-testid="button-scroll-top"
            aria-label={t("ui.scroll_to_top", { defaultValue: "Scroll to top" })}
            className="h-10 w-10 md:h-11 md:w-11 rounded-full shadow-lg backdrop-blur-md bg-background/85 border hover-elevate active-elevate-2"
          >
            <ArrowUp className="h-4 w-4 md:h-5 md:w-5" />
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
