import type { ConnectionOptions } from "mysql2/promise";

// mysql2 3.27부터 TLS 없는 연결에서 서버 공개키 받기를 막는다(중간에서 키를 바꿔치기할 수 있어서).
// 이 프로젝트의 DB는 같은 컴퓨터의 컨테이너라 그 주소에만 허용하고, 다른 주소면 드라이버 기본값대로 막힌다.
export function dbConfig(url = process.env.DATABASE_URL): ConnectionOptions & { uri: string } {
  if (!url) throw new Error("DATABASE_URL을 .env에 넣어야 합니다");
  return { uri: url, allowPublicKeyRetrieval: ["127.0.0.1", "localhost"].includes(new URL(url).hostname) };
}
