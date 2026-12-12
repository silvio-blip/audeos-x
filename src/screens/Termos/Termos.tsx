import { LegalPage } from "../Legal/LegalPage";

export function Termos() {
  return (
    <LegalPage
      title="Termos de Serviço"
      updatedAt="12 de dezembro de 2026"
      crossLabel="Política de Privacidade"
      crossTo="/privacidade"
    >
      <section>
        <h2>1. Objeto e aceitação</h2>
        <p>
          Estes Termos de Serviço regulam o acesso e a utilização do Àudeo X, uma ferramenta de
          visualização de áudio e exportação de vídeo que funciona no navegador do utilizador
          ("o Serviço"). Ao aceder ou utilizar o Serviço, aceita estes Termos na íntegra. Se não
          concordar com alguma disposição, deverá deixar de utilizar o Serviço.
        </p>
      </section>

      <section>
        <h2>2. Utilização adequada</h2>
        <p>
          O Serviço destina-se a fins pessoais e profissionais legítimos, nomeadamente à criação
          de visualizações e vídeos a partir de ficheiros do próprio utilizador. Ao utilizá-lo,
          compromete-se a:
        </p>
        <ul>
          <li>
            Utilizar apenas ficheiros de áudio, vídeo e imagem relativamente aos quais detém os
            direitos necessários ou autorização para o uso que lhes pretende dar;
          </li>
          <li>
            Não utilizar o Serviço para conteúdos ilícitos, difamatórios, fraudulentos ou que
            infrinjam direitos de terceiros;
          </li>
          <li>
            Não tentar perturbar, sobrecarregar ou comprometer a segurança do Serviço, nem
            contornar limitações técnicas impostas pela plataforma;
          </li>
          <li>
            Garantir que não carrega ficheiros maliciosos nem qualquer conteúdo que viole a
            legislação aplicável.
          </li>
        </ul>
        <p>
          O utilizador é o único responsável pelos ficheiros que seleciona, pelos vídeos que gera
          e pelo uso e publicação posterior desses conteúdos.
        </p>
      </section>

      <section>
        <h2>3. Propriedade intelectual</h2>
        <p>
          O Àudeo X, incluindo a sua interface, design, logótipo, textos e código, é propriedade
          do autor do projeto e está protegido pela legislação de propriedade intelectual
          aplicável. A utilização do Serviço não transfere qualquer direito sobre esses elementos.
        </p>
        <p>
          Os ficheiros fornecidos pelo utilizador e os vídeos por ele exportados permanecem
          propriedade do respetivo titular. Nada nestes Termos concede ao projeto qualquer
          direito sobre esse conteúdo, o qual é tratado exclusivamente no dispositivo do
          utilizador, conforme descrito na Política de Privacidade.
        </p>
      </section>

      <section>
        <h2>4. Limitações de responsabilidade</h2>
        <p>
          O Serviço é disponibilizado "tal como está", sem garantias expressas ou implícitas de
          qualquer tipo, incluindo quanto à disponibilidade contínua, ausência de erros ou
          adequação a um fim específico. A compatibilidade e o desempenho podem variar consoante
          o navegador, o dispositivo e as suas especificações.
        </p>
        <p>
          Na máxima medida permitida por lei, o autor do projeto não será responsável por danos
          diretos ou indiretos decorrentes da utilização ou da impossibilidade de utilização do
          Serviço, incluindo perda de dados, perda de lucros ou interrupção do serviço. É da
          responsabilidade do utilizador manter cópias de segurança dos seus ficheiros originais.
        </p>
      </section>

      <section>
        <h2>5. Alterações aos termos</h2>
        <p>
          Estes Termos podem ser atualizados a qualquer momento para refletir alterações ao
          Serviço ou exigências legais. A versão em vigor é sempre a publicada nesta página, com
          a respetiva data de atualização. A continuação da utilização do Serviço após qualquer
          alteração constitui aceitação dos Termos atualizados. Recomenda-se a consulta periódica
          desta página.
        </p>
      </section>
    </LegalPage>
  );
}
