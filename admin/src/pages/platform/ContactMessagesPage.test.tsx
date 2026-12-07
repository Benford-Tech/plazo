import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ContactMessagesPage from "./ContactMessagesPage";

const api = vi.hoisted(() => ({
  getContactMessages: vi.fn(),
  getContactMessage: vi.fn(),
  replyContactMessage: vi.fn(),
  setContactMessageHandled: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, adminApi: { ...actual.adminApi, ...api } };
});
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { firstName: "Joanny" }, startViewAs: vi.fn() }),
}));

const detail = {
  id: "m1",
  name: "Camille Martin",
  email: "camille@example.com",
  reference: "AL-884880719",
  message: "Bonjour, je n'ai pas reçu ma confirmation.",
  status: "new" as const,
  createdAt: "2026-12-07T08:42:00.000Z",
  repliedAt: null,
  handledAt: null,
  booking: { reference: "R7KQ2M", parking: "APL Parking", operatorId: "o1" },
  replies: [],
  from: "Plazo <contact@plazo.fr>",
  canReply: true,
};

beforeEach(() => {
  api.getContactMessages.mockResolvedValue({
    data: [
      {
        id: "m1",
        name: "Camille Martin",
        email: "camille@example.com",
        reference: "AL-884880719",
        preview: "Bonjour, je n'ai pas reçu ma confirmation.",
        status: "new",
        createdAt: "2026-12-07T08:42:00.000Z",
        repliedAt: null,
        replies: 0,
      },
    ],
    counts: { todo: 1, replied: 0, handled: 3 },
  });
  api.getContactMessage.mockResolvedValue({ data: detail });
  api.replyContactMessage.mockResolvedValue({
    data: {
      ...detail,
      status: "replied",
      replies: [{ id: "r1", body: "Je vous la renvoie.", sentByName: "Joanny", createdAt: "2026-12-07T09:00:00.000Z" }],
    },
  });
});

it("liste les messages, ouvre le fil et répond depuis l'adresse de Plazo", async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/plateforme/messages-site"]}>
        <ContactMessagesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByTestId("contact-view-handled")).toHaveTextContent("Traités · 3"));
  await userEvent.click(await screen.findByTestId("contact-row-m1"));
  expect(await screen.findByTestId("contact-booking")).toHaveTextContent("R7KQ2M · APL Parking");
  expect(screen.getByText("De : Plazo <contact@plazo.fr>")).toBeInTheDocument();
  expect(screen.getByTestId("contact-send")).toBeDisabled();
  await userEvent.type(screen.getByTestId("contact-reply-text"), "Je vous la renvoie.");
  await userEvent.click(screen.getByTestId("contact-send"));
  await waitFor(() => expect(api.replyContactMessage).toHaveBeenCalledWith("m1", "Je vous la renvoie."));
  expect(await screen.findByTestId("contact-reply")).toHaveTextContent("Réponse de Joanny");
});
