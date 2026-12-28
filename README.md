# T20 - Contador de Efeitos

Módulo para Foundry VTT (**v14 ou superior**) e o sistema **Tormenta20** que controla a duração de efeitos em atores.

## Como funciona

1. Quando uma **condição** (Abalado, Confuso, Alquebrado...) vai ser adicionada a um ator, o mestre recebe uma janela perguntando a duração. **A condição só é aplicada depois de confirmar a janela**; "Cancelar" ou fechar a janela não a aplica.
   - Toda condição pergunta, inclusive a que já vem com duração em rodadas (ex.: aplicada pelo card de uma magia): a janela abre com essa duração, e a contagem do módulo passa a valer no lugar dela.
   - Não perguntam: efeitos de magias e poderes que não são condições (ex.: Bênção, que dura a cena; efeitos em rodadas), que expiram pelo sistema; magias **sustentadas** (ex.: Velocidade) e as condições presas a elas, que duram enquanto o conjurador sustentar (veja abaixo); e outros efeitos que não são condições (criados na ficha, de itens etc.).
2. O mestre informa **quantos turnos** o efeito dura (ou escolhe "Sem duração", que aplica o efeito sem contagem).
3. Durante o combate, a cada turno completado a contagem diminui. Quando chega a zero, o efeito é **removido automaticamente** e uma mensagem é enviada no chat.

### O que é um turno

Um turno se completa quando **todos os atores da cena agiram**: a contagem diminui quando a iniciativa volta a **quem estava agindo quando o efeito foi aplicado**.

Exemplo, com a iniciativa A, B, C, D:

| Momento | B |
|---|---|
| Turno de A (rodada 1): A conjura uma magia e deixa B abalado por 2 turnos | abalado (2) |
| Turnos de B, C e D | abalado (2) |
| Turno de A (rodada 2) | abalado (1) |
| Turnos de B, C e D | abalado (1) |
| Turno de A (rodada 3) | deixa de estar abalado |
| Turno de B | não está mais abalado |

Efeitos aplicados fora do combate, ou cujo aplicador saiu do combate, descontam na virada da rodada. Efeitos gravados por versões anteriores em "rodadas" contam da mesma forma.

### Outros detalhes

- Se um jogador adicionar a condição, a janela aparece para o mestre, e a condição é aplicada quando ele confirmar. Sem mestre conectado, o efeito é aplicado direto, sem duração.
- Efeitos "ao usar" do T20 e efeitos filhos de condições (removidos junto com a condição) são ignorados.
- O Combat Tracker mostra os efeitos com duração e quanto falta; o mestre pode clicar para alterar.
- A ficha do efeito ganha um botão de ampulheta no cabeçalho para definir/alterar a duração.
- Voltar o turno no combate **não** devolve a duração já descontada.
- Fora de combate a contagem não anda.

## Fim da cena

O "Encerrar Cena" do sistema só remove efeitos que têm evento de expiração de cena ou combate. O módulo completa isso: ao encerrar a cena (ou o combate, se a cena segmentada estiver desligada), remove também:

- os efeitos com contagem de turnos deste módulo;
- as condições aplicadas sem duração (Caído, Abalado, Atordoado...).

Não são removidas: condições da lista de *condições mantidas* (padrão: morto, inconsciente, sangrando, petrificado, doente, envenenado, fatigado, exausto, sobrecarregado, invisível), condições com duração própria, condições vindas de itens ou de outra condição, e magias sustentadas (essas seguem a sustentação). Vale para os atores do combate ou, sem combate, para os personagens dos jogadores, como no sistema. A lista do que saiu vai para o chat.

## Magias sustentadas

Quando uma magia sustentada é lançada pelo sistema Tormenta20, o conjurador recebe a condição **Sustentando** (ligada aos efeitos da magia nos alvos). Isso vale também quando é o jogador quem aplica o efeito pelo chat: nesse caso o sistema não cria a condição, e o módulo a cria. O módulo aplica as regras de sustentação:

- **Custo**: sustentar custa sempre **1 PM por magia**, no início de cada turno do conjurador (primeiro dos PM temporários).
- **Confirmação**: no início de cada turno do conjurador aparece uma janela com as magias sustentadas. Ela vai para o **jogador dono do personagem** (se estiver conectado); para NPCs ou personagens sem jogador conectado, vai para o mestre. Desmarcar, clicar em "Encerrar todas" ou fechar a janela encerra a magia, e o sistema remove seus efeitos de todos os alvos.
- **Uma por vez**: só é possível manter uma magia sustentada. Ao lançar outra, a anterior é encerrada automaticamente. Se o personagem tiver um poder que permita sustentar mais, o mestre aumenta o limite pelo botão de mãos com brilho no cabeçalho da ficha do ator (ou da condição *Sustentando*). O botão só aparece em fichas com magias (ou que estejam sustentando algo ou já tenham o limite alterado).
- **Impedido de sustentar**: ficar inconsciente (ou sem poder sustentar) não derruba a magia na hora: ela continua até o próximo momento de pagar o custo, o início do turno do conjurador. Se nesse momento ele estiver **inconsciente, morto, atordoado, pasmo ou petrificado**, ou **sem PM**, a magia cai sem perguntar. Se o combate pular o turno dele (ex.: combatente derrotado, com "pular derrotados"), a verificação acontece quando o turno dele é pulado.
- **Devoção**: devotos de divindades que proíbem sustentar (padrão: Megalokk, configurável) recebem um aviso ao lançar, e a magia cai no início do turno seguinte. A divindade é lida do campo *Divindade* da ficha.
- **Magias com vários efeitos** (ex.: Orientação, com bônus para aliados e penalidade para inimigos) contam como **uma** magia: todos os efeitos do mesmo lançamento ficam ativos, custam 1 PM juntos e são mantidos ou encerrados juntos.
- O resultado vai para o chat. Esta função substitui a mensagem "Sustentar Efeitos" do sistema.
- Parar de sustentar fora da janela: basta remover a condição *Sustentando* do conjurador.

## Configurações

- Perguntar a duração ao adicionar condições
- Perguntar apenas em combate
- Mensagem quando um efeito acaba (mestre / todos / ninguém)
- Mostrar durações no Combat Tracker (mestre / todos / ninguém)
- Confirmar magias sustentadas a cada rodada
- Divindades que proíbem sustentar
- Remover efeitos ao fim da cena
- Condições mantidas ao fim da cena

## API

```js
game.modules.get("t20-contador-efeito").api.configure(effect); // abre a janela de duração
game.modules.get("t20-contador-efeito").api.getDuration(effect); // { remaining, total, unit, ... }
game.modules.get("t20-contador-efeito").api.requestSustain(actor); // pede a confirmação de sustentação agora
game.modules.get("t20-contador-efeito").api.setSustainLimit(actor); // define quantas magias o ator pode sustentar
```
