import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { useTranslation } from "react-i18next";

export default function Terms() {
  const { t } = useTranslation();

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <PageBreadcrumbs items={[{ label: t("public_pages.terms_title") }]} />
      <main className="flex-1 container mx-auto px-4 py-12 max-w-4xl">
        <h1 className="text-3xl md:text-4xl font-bold mb-8 text-center">
          {t("public_pages.terms_title")}
        </h1>

        <Card className="mb-8">
          <CardHeader>
            <CardTitle>{t("public_pages.terms_platform")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6 [&_p+p]:mt-2 [&_section]:leading-relaxed">
            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_provider")}
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p><strong>{t("public_pages.legal_company_name_label")}:</strong> Golden Life</p>
                <p><strong>{t("public_pages.legal_address_label")}:</strong> {t("public_pages.legal_company_address")}</p>
                <p><strong>{t("public_pages.legal_email_label")}:</strong> <span dir="ltr">Info@GoldenLife.Health, Admin@GoldenLife.Health</span></p>
                <p><strong>{t("public_pages.legal_phone_label")}:</strong> <span dir="ltr">+36702370103</span></p>
              </div>
              <p className="mt-4 text-muted-foreground">
                {t("public_pages.terms_provider_p1")}
              </p>
              <p className="text-muted-foreground">
                {t("public_pages.terms_provider_p2")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_scope")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.terms_scope_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_scope_1")}</li>
                <li>{t("public_pages.terms_scope_2")}</li>
                <li>{t("public_pages.terms_scope_3")}</li>
              </ul>
              <p className="mt-4 text-muted-foreground">
                {t("public_pages.terms_scope_note")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_booking")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.terms_booking_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_booking_1")}</li>
                <li>{t("public_pages.terms_booking_2")}</li>
              </ul>
              <p className="mt-4 text-muted-foreground mb-2">
                {t("public_pages.terms_payments_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_payments_1")}</li>
                <li>{t("public_pages.terms_payments_2")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_obligations")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.terms_obligations_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_obligations_1")}</li>
                <li>{t("public_pages.terms_obligations_2")}</li>
                <li>{t("public_pages.terms_obligations_3")}</li>
                <li>{t("public_pages.terms_obligations_4")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_cancellation")}
              </h2>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_cancel_1")}</li>
                <li>{t("public_pages.terms_cancel_2")}</li>
                <li>{t("public_pages.terms_cancel_3")}</li>
                <li>{t("public_pages.terms_cancel_4")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_prices")}
              </h2>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_prices_1")}</li>
                <li>{t("public_pages.terms_prices_2")}</li>
                <li>{t("public_pages.terms_prices_3")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_liability")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.terms_liability_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_liab_1")}</li>
                <li>{t("public_pages.terms_liab_2")}</li>
                <li>{t("public_pages.terms_liab_3")}</li>
                <li>{t("public_pages.terms_liab_4")}</li>
                <li>{t("public_pages.terms_liab_5")}</li>
              </ul>
              <p className="mt-4 text-muted-foreground">
                {t("public_pages.terms_liab_note")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_complaints")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.terms_complaints_intro")}
              </p>
              <div className="text-muted-foreground space-y-1">
                <p><strong>Golden Life</strong></p>
                <p>{t("public_pages.legal_company_address")}</p>
                <p>{t("public_pages.legal_email_label")}: <span dir="ltr">Info@GoldenLife.Health, Admin@GoldenLife.Health</span></p>
                <p>{t("public_pages.legal_phone_label")}: <span dir="ltr">+36702370103</span></p>
              </div>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_amendments")}
              </h2>
              <p className="text-muted-foreground">
                {t("public_pages.terms_amendments_body")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_law")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.terms_law_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.terms_law_1")}</li>
                <li>{t("public_pages.terms_law_2")}</li>
                <li>{t("public_pages.terms_law_3")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.terms_final")}
              </h2>
              <p className="text-muted-foreground">
                {t("public_pages.terms_final_body")}
              </p>
            </section>
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
