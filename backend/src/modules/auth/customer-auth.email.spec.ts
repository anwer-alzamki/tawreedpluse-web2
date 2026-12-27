/* eslint-disable @typescript-eslint/no-explicit-any -- partial mocks of Nest providers */
import { ConflictException, UnauthorizedException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { RegisterDto, UpdateCustomerEmailDto } from "./dto/auth.dto";
import { CustomerAuthService } from "./customer-auth.service";

const BASE = {
  fullName: "Sara Test",
  phone: "+966551234567",
  password: "Secret123",
};

async function errorsOf(cls: any, body: Record<string, unknown>) {
  const dto = plainToInstance(cls, body);
  return {
    dto,
    errors: (await validate(dto as object)).map((e) => e.property),
  };
}

function makeService(over: { customers?: Record<string, jest.Mock> } = {}) {
  const customer = {
    findFirst: jest.fn().mockResolvedValue(null),
    findUniqueOrThrow: jest
      .fn()
      .mockResolvedValue({ id: "c1", passwordHash: "hash" }),
    create: jest
      .fn()
      .mockImplementation(async ({ data }) => ({
        id: "c1",
        fullName: data.fullName,
        email: data.email,
        phone: data.phone,
      })),
    update: jest
      .fn()
      .mockImplementation(async ({ data }) => ({ id: "c1", ...data })),
    ...over.customers,
  };
  const passwords = {
    hash: jest.fn().mockResolvedValue("h"),
    verify: jest.fn().mockResolvedValue(true),
  };
  const tokens = { issue: jest.fn().mockResolvedValue({ accessToken: "a" }) };
  const access = { invalidateCustomer: jest.fn() };
  const notifications = { notifyAdmins: jest.fn() };
  const svc = new CustomerAuthService(
    { customer } as any,
    passwords as any,
    tokens as any,
    access as any,
    {} as any,
    notifications as any,
  );
  return { svc, customer, passwords, tokens, access, notifications };
}

describe("RegisterDto e-mail", () => {
  it("accepts registration without e-mail", async () => {
    const { errors } = await errorsOf(RegisterDto, BASE);
    expect(errors).toEqual([]);
  });
  it("treats a blank e-mail as not provided", async () => {
    const { dto, errors } = await errorsOf(RegisterDto, {
      ...BASE,
      email: "  ",
    });
    expect(errors).toEqual([]);
    expect((dto as RegisterDto).email).toBeUndefined();
  });
  it("accepts null e-mail", async () => {
    expect(
      (await errorsOf(RegisterDto, { ...BASE, email: null })).errors,
    ).toEqual([]);
  });
  it("lower-cases and accepts a valid e-mail", async () => {
    const { dto, errors } = await errorsOf(RegisterDto, {
      ...BASE,
      email: " Sara@Example.COM ",
    });
    expect(errors).toEqual([]);
    expect((dto as RegisterDto).email).toBe("sara@example.com");
  });
  it("rejects an invalid e-mail", async () => {
    expect(
      (await errorsOf(RegisterDto, { ...BASE, email: "not-an-email" })).errors,
    ).toContain("email");
  });
});

describe("UpdateCustomerEmailDto", () => {
  it("accepts a valid e-mail, null (remove), rejects invalid or missing", async () => {
    expect(
      (
        await errorsOf(UpdateCustomerEmailDto, {
          email: "a@b.co",
          currentPassword: "x",
        })
      ).errors,
    ).toEqual([]);
    expect(
      (
        await errorsOf(UpdateCustomerEmailDto, {
          email: null,
          currentPassword: "x",
        })
      ).errors,
    ).toEqual([]);
    expect(
      (
        await errorsOf(UpdateCustomerEmailDto, {
          email: "nope",
          currentPassword: "x",
        })
      ).errors,
    ).toContain("email");
    expect(
      (await errorsOf(UpdateCustomerEmailDto, { currentPassword: "x" })).errors,
    ).toContain("email");
    expect(
      (await errorsOf(UpdateCustomerEmailDto, { email: "a@b.co" })).errors,
    ).toContain("currentPassword");
  });
});

describe("CustomerAuthService e-mail", () => {
  it("registers without e-mail: stores null, only checks the phone for duplicates", async () => {
    const { svc, customer, tokens } = makeService();
    const meta = {};
    const res = await svc.register(plainToInstance(RegisterDto, BASE), meta);
    expect(customer.findFirst.mock.calls[0][0].where.OR).toEqual([
      { phone: BASE.phone },
    ]);
    expect(customer.create.mock.calls[0][0].data.email).toBeNull();
    expect(tokens.issue.mock.calls[0][0].email).toBeNull();
    expect(res.customer.email).toBeNull();
  });
  it("registers with an e-mail and rejects a duplicate e-mail", async () => {
    const ok = makeService();
    await ok.svc.register(
      plainToInstance(RegisterDto, { ...BASE, email: "a@b.co" }),
      {},
    );
    expect(ok.customer.create.mock.calls[0][0].data.email).toBe("a@b.co");
    const dup = makeService({
      customers: {
        findFirst: jest.fn().mockResolvedValue({ email: "a@b.co" }),
      },
    });
    await expect(
      dup.svc.register(
        plainToInstance(RegisterDto, { ...BASE, email: "a@b.co" }),
        {},
      ),
    ).rejects.toThrow("E-mail is already registered");
  });
  it("reports a phone clash when no e-mail was sent", async () => {
    const dup = makeService({
      customers: { findFirst: jest.fn().mockResolvedValue({ email: null }) },
    });
    await expect(
      dup.svc.register(plainToInstance(RegisterDto, BASE), {}),
    ).rejects.toThrow("Phone number is already registered");
  });
  it("logs in a customer with no e-mail (token carries null e-mail)", async () => {
    const found = {
      id: "c1",
      passwordHash: "h",
      status: "ACTIVE",
      email: null,
    };
    const { svc, tokens } = makeService({
      customers: {
        findFirst: jest.fn().mockResolvedValue(found),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ id: "c1", email: null }),
      },
    });
    const res = await svc.login(
      { identifier: "+966551234567", password: "Secret123" },
      {},
    );
    expect(tokens.issue.mock.calls[0][0].email).toBeNull();
    expect(res.customer.email).toBeNull();
  });
  it("forgot-password never mails a customer who has no e-mail", async () => {
    const send = jest.fn();
    const { svc, customer } = makeService();
    (svc as any).mail = { send, resetUrl: "x" };
    customer.findFirst.mockResolvedValue({ id: "c1", email: null });
    await svc.forgotPassword("a@b.co");
    expect(send).not.toHaveBeenCalled();
  });

  describe("changeEmail", () => {
    it("adds / edits an e-mail and invalidates the cached principal", async () => {
      const { svc, customer, access } = makeService();
      const res = await svc.changeEmail("c1", "new@b.co", "Secret123");
      expect(customer.update.mock.calls[0][0].data).toEqual({
        email: "new@b.co",
      });
      expect(res.email).toBe("new@b.co");
      expect(access.invalidateCustomer).toHaveBeenCalledWith("c1");
    });
    it("removes the e-mail with null", async () => {
      const { svc, customer } = makeService();
      await svc.changeEmail("c1", null, "Secret123");
      expect(customer.update.mock.calls[0][0].data).toEqual({ email: null });
      expect(customer.findFirst).not.toHaveBeenCalled();
    });
    it("rejects a wrong password without changing anything", async () => {
      const { svc, customer, passwords } = makeService();
      passwords.verify.mockResolvedValue(false);
      await expect(
        svc.changeEmail("c1", "x@y.co", "bad"),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(customer.update).not.toHaveBeenCalled();
    });
    it("rejects an e-mail used by another customer (pre-check and unique-index race)", async () => {
      const taken = makeService({
        customers: { findFirst: jest.fn().mockResolvedValue({ id: "other" }) },
      });
      await expect(
        taken.svc.changeEmail("c1", "x@y.co", "p"),
      ).rejects.toBeInstanceOf(ConflictException);
      const race = makeService({
        customers: {
          update: jest
            .fn()
            .mockRejectedValue(
              new Prisma.PrismaClientKnownRequestError("dup", {
                code: "P2002",
                clientVersion: "5",
              }),
            ),
        },
      });
      await expect(
        race.svc.changeEmail("c1", "x@y.co", "p"),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
