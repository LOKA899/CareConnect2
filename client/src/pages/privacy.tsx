import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { useTranslation } from "react-i18next";

export default function Privacy() {
  const { t } = useTranslation();

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <PageBreadcrumbs items={[{ label: t("common.privacy_policy") }]} />
      <main className="flex-1 container mx-auto px-4 py-12 max-w-4xl">
        <h1 className="text-3xl md:text-4xl font-bold mb-8 text-center">
          {t("public_pages.privacy_title")}
        </h1>

        <Card className="mb-8">
          <CardHeader>
            <CardTitle>Golden Life</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6 [&_p+p]:mt-2 [&_section]:leading-relaxed">
            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_controller")}
              </h2>
              <div className="space-y-1 text-muted-foreground">
                <p><strong>Golden Life</strong></p>
                <p>{t("public_pages.legal_company_address")}</p>
                <p>{t("public_pages.legal_email_label")}: <span dir="ltr">Info@GoldenLife.Health, Admin@GoldenLife.Health</span></p>
                <p>{t("public_pages.legal_phone_label")}: <span dir="ltr">+36702370103</span></p>
              </div>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_categories")}
              </h2>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_personal")}
              </h3>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1 mb-4">
                <li>{t("public_pages.privacy_personal_name")}</li>
                <li>{t("public_pages.privacy_personal_phone")}</li>
                <li>{t("public_pages.privacy_personal_email")}</li>
                <li>{t("public_pages.privacy_personal_appointment")}</li>
                <li>{t("public_pages.privacy_personal_payment")}</li>
              </ul>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_sensitive")}
              </h3>
              <p className="text-muted-foreground mb-4">
                {t("public_pages.privacy_sensitive_body")}
              </p>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_technical")}
              </h3>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_tech_ip")}</li>
                <li>{t("public_pages.privacy_tech_browser")}</li>
                <li>{t("public_pages.privacy_tech_device")}</li>
                <li>{t("public_pages.privacy_tech_cookies")}</li>
                <li>{t("public_pages.privacy_tech_logs")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_purpose")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.privacy_purpose_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_purpose_1")}</li>
                <li>{t("public_pages.privacy_purpose_2")}</li>
                <li>{t("public_pages.privacy_purpose_3")}</li>
                <li>{t("public_pages.privacy_purpose_4")}</li>
                <li>{t("public_pages.privacy_purpose_5")}</li>
                <li>{t("public_pages.privacy_purpose_6")}</li>
                <li>{t("public_pages.privacy_purpose_7")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_basis")}
              </h2>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_basis_1")}</li>
                <li>{t("public_pages.privacy_basis_2")}</li>
                <li>{t("public_pages.privacy_basis_3")}</li>
                <li>{t("public_pages.privacy_basis_4")}</li>
                <li>{t("public_pages.privacy_basis_5")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_retention")}
              </h2>
              <p className="text-muted-foreground mb-3">
                {t("public_pages.privacy_retention_intro")}
              </p>
              <div className="overflow-x-auto mb-3">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="text-start py-2 pe-4 font-medium">
                        {t("public_pages.privacy_retention_col_category")}
                      </th>
                      <th className="text-start py-2 font-medium">
                        {t("public_pages.privacy_retention_col_period")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-muted-foreground">
                    <tr className="border-b border-border/50">
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_1_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_1_per")}</td>
                    </tr>
                    <tr className="border-b border-border/50">
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_2_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_2_per")}</td>
                    </tr>
                    <tr className="border-b border-border/50">
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_3_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_3_per")}</td>
                    </tr>
                    <tr className="border-b border-border/50">
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_4_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_4_per")}</td>
                    </tr>
                    <tr className="border-b border-border/50">
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_5_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_5_per")}</td>
                    </tr>
                    <tr className="border-b border-border/50">
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_6_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_6_per")}</td>
                    </tr>
                    <tr className="border-b border-border/50">
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_7_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_7_per")}</td>
                    </tr>
                    <tr>
                      <td className="py-2 pe-4">{t("public_pages.privacy_ret_8_cat")}</td>
                      <td className="py-2">{t("public_pages.privacy_ret_8_per")}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="text-muted-foreground text-sm">
                {t("public_pages.privacy_retention_note")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_transfers")}
              </h2>
              <p className="text-muted-foreground mb-4">
                {t("public_pages.privacy_transfers_intro")}
              </p>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_internal")}
              </h3>
              <p className="text-muted-foreground mb-4">
                {t("public_pages.privacy_internal_body")}
              </p>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_external")}
              </h3>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_ext_1")}</li>
                <li>{t("public_pages.privacy_ext_2")}</li>
                <li>{t("public_pages.privacy_ext_3")}</li>
                <li>{t("public_pages.privacy_ext_4")}</li>
                <li>{t("public_pages.privacy_ext_5")}</li>
                <li>{t("public_pages.privacy_ext_6")}</li>
                <li>{t("public_pages.privacy_ext_7")}</li>
              </ul>
              <p className="mt-4 text-muted-foreground">
                {t("public_pages.privacy_scc")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_rights")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.privacy_rights_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_rights_1")}</li>
                <li>{t("public_pages.privacy_rights_2")}</li>
                <li>{t("public_pages.privacy_rights_3")}</li>
                <li>{t("public_pages.privacy_rights_4")}</li>
                <li>{t("public_pages.privacy_rights_5")}</li>
                <li>{t("public_pages.privacy_rights_6")}</li>
                <li>{t("public_pages.privacy_rights_7")}</li>
              </ul>
              <p className="mt-4 text-muted-foreground">
                {t("public_pages.privacy_requests_label")}: <span dir="ltr">Info@GoldenLife.Health</span> {t("public_pages.legal_or")} <span dir="ltr">Admin@GoldenLife.Health</span>
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_security")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.privacy_security_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_sec_1")}</li>
                <li>{t("public_pages.privacy_sec_2")}</li>
                <li>{t("public_pages.privacy_sec_3")}</li>
                <li>{t("public_pages.privacy_sec_4")}</li>
                <li>{t("public_pages.privacy_sec_5")}</li>
              </ul>
              <p className="mt-4 text-muted-foreground">
                {t("public_pages.privacy_sec_note")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_marketing")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.privacy_marketing_1")}
              </p>
              <p className="text-muted-foreground">
                {t("public_pages.privacy_marketing_2")} <span dir="ltr">Info@GoldenLife.Health</span> {t("public_pages.legal_or")} <span dir="ltr">Admin@GoldenLife.Health</span>
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_complaints")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.privacy_complaints_intro")}
              </p>
              <p className="text-muted-foreground">
                <strong>{t("public_pages.privacy_complaints_authority")}</strong><br />
                {t("public_pages.privacy_complaints_website")}:{" "}
                <a
                  href="https://naih.hu"
                  className="text-primary hover:underline"
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                >
                  https://naih.hu
                </a>
              </p>
            </section>
          </CardContent>
        </Card>

        <Card className="mb-8">
          <CardHeader>
            <CardTitle>{t("public_pages.privacy_cookie_title")}</CardTitle>
          </CardHeader>
          <CardContent className="prose prose-sm max-w-none dark:prose-invert space-y-6">
            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_cookie_what")}
              </h2>
              <p className="text-muted-foreground">
                {t("public_pages.privacy_cookie_what_body")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_cookie_types")}
              </h2>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_cookie_necessary")}
              </h3>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1 mb-4">
                <li>{t("public_pages.privacy_cookie_nec_1")}</li>
                <li>{t("public_pages.privacy_cookie_nec_2")}</li>
                <li>{t("public_pages.privacy_cookie_nec_3")}</li>
              </ul>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_cookie_performance")}
              </h3>
              <p className="text-muted-foreground mb-4">
                {t("public_pages.privacy_cookie_performance_body")}
              </p>

              <h3 className="text-lg font-medium mb-2">
                {t("public_pages.privacy_cookie_marketing")}
              </h3>
              <p className="text-muted-foreground">
                {t("public_pages.privacy_cookie_marketing_body")}
              </p>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_cookie_duration")}
              </h2>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_cookie_dur_1")}</li>
                <li>{t("public_pages.privacy_cookie_dur_2")}</li>
              </ul>
            </section>

            <Separator />

            <section>
              <h2 className="text-xl font-semibold mb-4">
                {t("public_pages.privacy_cookie_consent")}
              </h2>
              <p className="text-muted-foreground mb-2">
                {t("public_pages.privacy_cookie_consent_intro")}
              </p>
              <ul className="list-disc ps-6 text-muted-foreground space-y-1">
                <li>{t("public_pages.privacy_cookie_con_1")}</li>
                <li>{t("public_pages.privacy_cookie_con_2")}</li>
                <li>{t("public_pages.privacy_cookie_con_3")}</li>
              </ul>
              <p className="mt-4 text-muted-foreground">
                {t("public_pages.privacy_cookie_withdraw")}
              </p>
            </section>
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
}
