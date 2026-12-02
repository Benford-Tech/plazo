import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Agreements } from "@/lib/types";
import { OperatorAgreementsCard } from "./OperatorAgreementsCard";

// 01/12/2026, « pouvoir inviter à signer un contrat », choice B (button + one reminder).
const api = vi.hoisted(() => ({
  getOperatorAgreements: vi.fn(),
  inviteOperatorAgreements: vi.fn(),
  setOperatorAgreementsStart: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, adminApi: { ...actual.adminApi, ...api } };
});

const agreement = (kind: "pro_terms" | "listing", title: string) => ({
  kind,
  title,
  version: "2026-12-01",
  parties: [],
  articles: [],
  textSha256: "x",
  signed: null,
  history: [],
});

const base: Agreements = {
  agreements: [agreement("pro_terms", "Conditions d'utilisation de Plazo Pro"), agreement("listing", "Contrat de diffusion des annonces")],
  sellsOnPlazo: false,
  toSign: ["pro_terms"],
  canSign: false,
  plan: null,
  startOn: null,
  invite: { sentAt: null, recipients: null, reminderAt: null, remindedAt: null },
} as unknown as Agreements;

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OperatorAgreementsCard operatorId="op1" />
    </QueryClientProvider>,
  );
}

describe("OperatorAgreementsCard · invitation à signer", () => {
  beforeEach(() => vi.clearAllMocks());

  it("invite les gérants avec la relance cochée, puis dit quand", async () => {
    api.getOperatorAgreements.mockResolvedValue(base);
    api.inviteOperatorAgreements.mockResolvedValue({
      ...base,
      invite: { sentAt: "2026-12-01T13:05:00Z", recipients: 2, reminderAt: "2026-12-08T13:05:00Z", remindedAt: null },
    });
    renderCard();
    const button = await screen.findByTestId("agreements-invite-button");
    expect(button).toHaveTextContent("Inviter à signer par e-mail");
    expect(screen.getByTestId("agreements-invite-remind")).toBeChecked();
    await userEvent.click(button);
    await waitFor(() => expect(api.inviteOperatorAgreements).toHaveBeenCalledWith("op1", true));
    expect(await screen.findByTestId("agreements-invite-status")).toHaveTextContent("à 2 gérants");
    expect(screen.getByTestId("agreements-invite-status")).toHaveTextContent("Relance prévue le");
    expect(screen.getByTestId("agreements-invite-button")).toHaveTextContent("Renvoyer l'invitation");
  });

  it("sans relance quand on la décoche, et rien quand tout est signé", async () => {
    api.getOperatorAgreements.mockResolvedValue(base);
    api.inviteOperatorAgreements.mockResolvedValue(base);
    const { unmount } = renderCard();
    await userEvent.click(await screen.findByTestId("agreements-invite-remind"));
    await userEvent.click(screen.getByTestId("agreements-invite-button"));
    await waitFor(() => expect(api.inviteOperatorAgreements).toHaveBeenCalledWith("op1", false));
    unmount();

    api.getOperatorAgreements.mockResolvedValue({ ...base, toSign: [] });
    renderCard();
    await screen.findByTestId("operator-agreements");
    expect(screen.queryByTestId("agreements-invite")).toBeNull();
  });
});

describe("OperatorAgreementsCard · date de début (02/12/2026)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("pose une date pour les deux contrats, puis revient à la signature", async () => {
    api.getOperatorAgreements.mockResolvedValue(base);
    api.setOperatorAgreementsStart.mockResolvedValue({ ...base, startOn: "2027-01-01" });
    renderCard();
    expect(await screen.findByTestId("agreements-start-signature")).toBeChecked();
    expect(screen.getByTestId("agreements-start-save")).toBeDisabled();
    await userEvent.click(screen.getByTestId("agreements-start-dated"));
    expect(screen.getByTestId("agreements-start-save")).toBeDisabled();
    await userEvent.type(screen.getByTestId("agreements-start-day"), "2027-01-01");
    await userEvent.click(screen.getByTestId("agreements-start-save"));
    await waitFor(() => expect(api.setOperatorAgreementsStart).toHaveBeenCalledWith("op1", "2027-01-01"));
    expect(await screen.findByText("Pas encore signé · début le 1er janvier 2027")).toBeInTheDocument();

    api.setOperatorAgreementsStart.mockResolvedValue({ ...base, startOn: null });
    await userEvent.click(screen.getByTestId("agreements-start-signature"));
    await userEvent.click(screen.getByTestId("agreements-start-save"));
    await waitFor(() => expect(api.setOperatorAgreementsStart).toHaveBeenLastCalledWith("op1", null));
  });
});
