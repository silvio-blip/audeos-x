import { LegalPage } from "../Legal/LegalPage";

export function Privacidade() {
  return (
    <LegalPage
      title="Política de Privacidade"
      updatedAt="12 de dezembro de 2026"
      crossLabel="Termos de Serviço"
      crossTo="/termos"
    >
      <section>
        <h2>1. Âmbito e princípio geral</h2>
        <p>
          Esta Política de Privacidade explica como o Àudeo X trata os dados no âmbito da sua
          utilização. O princípio orientador é simples: <strong>recolha mínima de dados</strong>.
          A aplicação foi concebida para funcionar localmente, no navegador e no dispositivo do
          utilizador, sem necessidade de conta, registo ou envio de ficheiros para servidores.
        </p>
      </section>

      <section>
        <h2>2. Dados recolhidos</h2>
        <p>Na utilização normal do Serviço, apenas podem ser tratados os seguintes dados:</p>
        <ul>
          <li>
            <strong>Ficheiros selecionados pelo utilizador</strong> (áudio, vídeo e imagens),
            escolhidos voluntariamente no seu dispositivo para gerar a visualização e exportar o
            vídeo;
          </li>
          <li>
            <strong>Definições de utilização</strong> durante a sessão (modo, paleta, resolução,
            entre outros), apenas em memória enquanto a página está aberta;
          </li>
          <li>
            <strong>Dados técnicos de acesso</strong> registados automaticamente pela
            infraestrutura de alojamento do site (por exemplo, endereço IP, tipo de navegador e
            data/hora do pedido), exclusivamente para assegurar o funcionamento, a segurança e a
            prevenção de abusos.
          </li>
        </ul>
        <p>
          O Serviço não pede nome, endereço de e-mail nem qualquer outra informação pessoal para
          ser utilizado, e não recolhe dados de localização.
        </p>
      </section>

      <section>
        <h2>3. Processamento local e armazenamento de ficheiros</h2>
        <p>
          Os ficheiros do utilizador são processados <strong>localmente, no próprio
          navegador</strong>: a análise do áudio, a geração da visualização e a exportação do
          vídeo acontecem no dispositivo. Os ficheiros <strong>não são enviados nem armazenados
          em servidores</strong> do projeto, nem partilhados com terceiros por essa via.
        </p>
        <p>
          Os dados dos ficheiros existem apenas em memória volátil durante a sessão. Fechar o
          separador ou a página elimina-os. Os vídeos exportados são gerados e guardados apenas
          no dispositivo do utilizador, através da transferência iniciada por ele.
        </p>
      </section>

      <section>
        <h2>4. Cookies e armazenamento local</h2>
        <p>
          A aplicação <strong>não utiliza cookies de marketing, publicidade ou rastreio</strong>,
          nem recorre a armazenamento local persistente para criar perfis de utilizador. Podem,
          contudo, existir registos técnicos temporários gerados pelo navegador (como a cache de
          conteúdos estáticos do site) e, quando aplicável, cookies estritamente necessários ao
          funcionamento e à segurança da infraestrutura de alojamento — nunca para publicidade
          comportamental.
        </p>
      </section>

      <section>
        <h2>5. Partilha com terceiros</h2>
        <p>
          Não vendemos, alugamos nem partilhamos dados pessoais com terceiros para fins
          comerciais. Os únicos tratamentos externos são os inerentes ao alojamento do site
          (infraestrutura necessária para entregar as páginas e os ficheiros da aplicação) e,
          quando exigido por lei, o cumprimento de obrigações legais junto das autoridades
          competentes.
        </p>
      </section>

      <section>
        <h2>6. Direitos do utilizador (RGPD)</h2>
        <p>
          Nos termos do Regulamento Geral sobre a Proteção de Dados (RGPD), quando lhe sejam
          aplicáveis dados pessoais tratados pelo projeto, o utilizador pode exercer os direitos
          de acesso, retificação, apagamento, limitação do tratamento, oposição e portabilidade
          dos dados, bem como retirar qualquer consentimento prestado. Dado que os ficheiros são
          processados localmente no seu dispositivo, o controlo direto sobre esses dados
          permanece consigo: pode eliminá-los a qualquer momento fechando a página.
        </p>
        <p>
          Para exercer qualquer destes direitos, ou em caso de dúvidas sobre esta Política, o
          utilizador pode contactar o responsável pelo projeto através dos canais de contacto
          associados a este site. Tem ainda o direito de apresentar reclamação junto da
          autoridade de controlo competente no seu país, em Portugal a Comissão Nacional de
          Proteção de Dados (CNPD).
        </p>
      </section>

      <section>
        <h2>7. Alterações a esta política</h2>
        <p>
          Esta Política pode ser atualizada para refletir alterações ao Serviço ou à legislação
          aplicável. A versão em vigor é sempre a publicada nesta página, com a respetiva data
          de atualização.
        </p>
      </section>
    </LegalPage>
  );
}
