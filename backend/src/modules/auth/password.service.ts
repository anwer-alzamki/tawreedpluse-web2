import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';


@Injectable()
export class PasswordService {
  private readonly rounds: number;
  /** Hash compared against when the account does not exist, to equalise response timing. */
  private readonly dummyHash: string;

  constructor(config: ConfigService) {
    this.rounds = config.get<number>('bcryptRounds') ?? 12;
    this.dummyHash = bcrypt.hashSync('shely-timing-equaliser', this.rounds);
  }

  hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, this.rounds);
  }

  async verify(plain: string, hash: string | null | undefined): Promise<boolean> {
    const ok = await bcrypt.compare(plain, hash ?? this.dummyHash);
    return !!hash && ok;
  }
}
